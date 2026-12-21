"""Numerical tools consume bounded aggregated or scoped numeric inputs only."""

import itertools
import json
import math
import sys
import warnings

import numpy as np


def _clean_float(val):
    if val is None:
        return None
    f = float(val)
    return f if math.isfinite(f) else None


def _group_summary(group_label, vals):
    arr = np.asarray(vals, dtype=float)
    q1, med, q3 = np.percentile(arr, [25, 50, 75])
    return {
        "group": str(group_label),
        "n": len(arr),
        "min": float(np.min(arr)),
        "q1": float(q1),
        "median": float(med),
        "q3": float(q3),
        "max": float(np.max(arr)),
        "mean": float(np.mean(arr)),
        "sd": float(np.std(arr, ddof=1)) if len(arr) > 1 else 0.0,
    }


def predict(method, x, h, season=0):
    if method == "ETS":
        from statsmodels.tsa.holtwinters import ExponentialSmoothing

        return ExponentialSmoothing(x, trend="add", damped_trend=True).fit().forecast(h)
    if method == "ETS seasonal":
        from statsmodels.tsa.holtwinters import ExponentialSmoothing

        return (
            ExponentialSmoothing(
                x,
                trend="add",
                damped_trend=True,
                seasonal="add",
                seasonal_periods=season,
            )
            .fit()
            .forecast(h)
        )
    if method == "ARIMA":
        from statsmodels.tsa.arima.model import ARIMA

        return ARIMA(x, order=(1, 1, 0)).fit().forecast(h)
    if method == "Theta":
        from statsmodels.tsa.forecasting.theta import ThetaModel

        return ThetaModel(x, deseasonalize=False).fit().forecast(h)
    if method == "Croston SBA":
        idx = np.flatnonzero(x)
        if len(idx) < 2 or np.any(x < 0):
            raise ValueError("Insufficient intermittent observations")
        size, interval = x[idx[0]], float(idx[0] + 1)
        for a, b in itertools.pairwise(idx):
            size = 0.9 * size + 0.1 * x[b]
            interval = 0.9 * interval + 0.1 * (b - a)
        return np.full(h, 0.95 * size / interval)
    if method == "Lag forest":
        from sklearn.ensemble import RandomForestRegressor

        # Fit on past lags only; recurse on predictions for longer horizons.
        windows = np.lib.stride_tricks.sliding_window_view(x, 5)
        fit = RandomForestRegressor(
            n_estimators=32, max_depth=5, min_samples_leaf=2, random_state=47, n_jobs=1
        ).fit(windows[:, :-1], windows[:, -1])
        seq = list(x)
        for _ in range(h):
            seq.append(fit.predict([seq[-4:]])[0])
        return seq[-h:]
    raise ValueError("Unknown method")


def _run_forecast(data, detailed=False):
    x = np.asarray(data["values"], dtype=float)
    if x.ndim != 1 or not 4 <= len(x) <= 1000 or not np.isfinite(x).all():
        raise ValueError("Invalid series")
    h, origins = data["horizon"], data["origins"]
    season = int(data.get("season", 0) or 0)
    if not 1 <= h <= 24 or not 1 <= origins <= 12:
        raise ValueError("Invalid horizon")
    start = len(x) - h - origins + 1
    if start < 8:
        raise ValueError("Invalid forecast training window")
    from statsmodels.tools.sm_exceptions import ConvergenceWarning

    methods = ["ETS", "ARIMA", "Theta"]
    if season >= 4 and start >= 2 * season:
        methods.append("ETS seasonal")
    if start >= 32:
        methods.append("Lag forest")
    if np.count_nonzero(x[:start] == 0) >= start / 4:
        methods.append("Croston SBA")
    candidates = {}
    folds = {}
    rejected = []
    for name in methods:
        try:
            with warnings.catch_warnings():
                warnings.simplefilter("error", RuntimeWarning)
                warnings.simplefilter("error", ConvergenceWarning)
                origin_indices = list(range(start, len(x) - h + 1))
                all_forecasts = []
                model_folds = []
                for idx_pos, i in enumerate(origin_indices):
                    preds = np.asarray(
                        predict(name, x[:i], h, season=season), dtype=float
                    )
                    if not np.isfinite(preds).all():
                        raise ValueError("Non-finite backtest forecast")
                    all_forecasts.append(preds.tolist())
                    for k in range(h):
                        actual = float(x[i + k])
                        predicted = float(preds[k])
                        model_folds.append(
                            {
                                "origin": idx_pos,
                                "horizon": k + 1,
                                "actual": actual,
                                "predicted": predicted,
                                "error": predicted - actual,
                            }
                        )
                final_preds = np.asarray(
                    predict(name, x, h, season=season), dtype=float
                )
                if not np.isfinite(final_preds).all():
                    raise ValueError("Non-finite future forecast")
                all_forecasts.append(final_preds.tolist())
                candidates[name] = all_forecasts
                folds[name] = model_folds
        except (
            ValueError,
            ArithmeticError,
            RuntimeWarning,
            ConvergenceWarning,
            np.linalg.LinAlgError,
        ) as exc:
            rejected.append({"model": name, "reason": str(exc)[:160] or "fit_failed"})
            continue
    if detailed:
        return {"candidates": candidates, "folds": folds, "rejected": rejected}
    return candidates


def _run_cv_check(data):
    out = []
    for item in data["series"]:
        arr = np.asarray(item["values"], dtype=float)
        if arr.ndim != 1 or len(arr) == 0 or not np.isfinite(arr).all():
            raise ValueError("Invalid dispersion series")
        mean_val = float(np.mean(arr))
        pop_sd = float(np.std(arr, ddof=0))
        sample_sd = float(np.std(arr, ddof=1)) if len(arr) > 1 else 0.0
        q1, med, q3 = np.percentile(arr, [25, 50, 75])
        eps = 1e-12
        pop_cv = (100.0 * pop_sd / mean_val) if mean_val > eps else None
        sample_cv = (
            (100.0 * sample_sd / mean_val)
            if (mean_val > eps and len(arr) > 1)
            else None
        )
        out.append(
            {
                "entity": str(item["entity"]),
                "n": len(arr),
                "total": float(np.sum(arr)),
                "mean": mean_val,
                "popSd": pop_sd,
                "sampleSd": sample_sd,
                "popCv": _clean_float(pop_cv),
                "sampleCv": _clean_float(sample_cv),
                "min": float(np.min(arr)),
                "q1": float(q1),
                "median": float(med),
                "q3": float(q3),
                "max": float(np.max(arr)),
            }
        )
    return out


def _run_correlation_test(data):
    import statsmodels.api as sm
    from scipy import stats as sps

    x = np.asarray(data["x"], dtype=float)
    y = np.asarray(data["y"], dtype=float)
    if (
        x.ndim != 1
        or y.ndim != 1
        or len(x) != len(y)
        or not 3 <= len(x) <= 50000
        or not (np.isfinite(x).all() and np.isfinite(y).all())
    ):
        raise ValueError("Invalid correlation pairs")
    n = len(x)
    distinct_x = len(np.unique(x))
    distinct_y = len(np.unique(y))
    const_x = distinct_x < 2 or float(np.std(x)) == 0.0
    const_y = distinct_y < 2 or float(np.std(y)) == 0.0

    pearson_r = pearson_p = ci_lo = ci_hi = None
    spearman_rho = spearman_p = None
    kendall_tau = kendall_p = None
    nonlin_p = None
    nonlin_detected = False
    influential = 0
    cluster_count = cluster_slope = cluster_se = cluster_p = None

    if not const_x and not const_y:
        pr = sps.pearsonr(x, y)
        pearson_r = _clean_float(pr.statistic)
        pearson_p = _clean_float(pr.pvalue)
        if pearson_r is not None and n >= 4 and abs(pearson_r) < 1.0 - 1e-12:
            z = math.atanh(pearson_r)
            se_z = 1.0 / math.sqrt(n - 3)
            ci_lo = _clean_float(math.tanh(z - 1.959963984540054 * se_z))
            ci_hi = _clean_float(math.tanh(z + 1.959963984540054 * se_z))
        sr = sps.spearmanr(x, y)
        spearman_rho = _clean_float(sr.statistic)
        spearman_p = _clean_float(sr.pvalue)
        if n <= 10000:
            kr = sps.kendalltau(x, y)
            kendall_tau = _clean_float(kr.statistic)
            kendall_p = _clean_float(kr.pvalue)

        # OLS diagnostics + quadratic nonlinearity check
        x_centered = x - np.mean(x)
        design_lin = sm.add_constant(x_centered)
        ols_lin = sm.OLS(y, design_lin).fit()
        cooks = ols_lin.get_influence().cooks_distance[0]
        influential = int(np.sum(np.isfinite(cooks) & (cooks > 4.0 / n)))

        if distinct_x >= 3 and n >= 6:
            try:
                design_quad = np.column_stack([np.ones(n), x_centered, x_centered**2])
                ols_quad = sm.OLS(y, design_quad).fit()
                f_res = ols_quad.compare_f_test(ols_lin)
                nonlin_p = _clean_float(f_res[1])
                nonlin_detected = bool(nonlin_p is not None and nonlin_p < 0.05)
            except (ValueError, np.linalg.LinAlgError):
                nonlin_p = None

        clusters = data.get("clusters")
        if clusters and len(clusters) == n:
            labels = np.asarray([str(c) for c in clusters])
            unique_clusters = np.unique(labels)
            if len(unique_clusters) >= 4:
                try:
                    robust = sm.OLS(y, design_lin).fit(
                        cov_type="cluster", cov_kwds={"groups": labels}
                    )
                    cluster_count = len(unique_clusters)
                    cluster_slope = _clean_float(robust.params[1])
                    cluster_se = _clean_float(robust.bse[1])
                    cluster_p = _clean_float(robust.pvalues[1])
                except (ValueError, np.linalg.LinAlgError):
                    pass

    normality_method = None
    x_norm_p = y_norm_p = None
    with warnings.catch_warnings():
        warnings.simplefilter("ignore")
        if n <= 5000 and n >= 3:
            normality_method = "Shapiro-Wilk"
            if not const_x:
                x_norm_p = _clean_float(sps.shapiro(x).pvalue)
            if not const_y:
                y_norm_p = _clean_float(sps.shapiro(y).pvalue)
        elif n >= 8:
            normality_method = "D'Agostino-Pearson"
            if not const_x:
                x_norm_p = _clean_float(sps.normaltest(x).pvalue)
            if not const_y:
                y_norm_p = _clean_float(sps.normaltest(y).pvalue)

    result = {
        "pairCount": n,
        "distinctX": distinct_x,
        "distinctY": distinct_y,
        "constantX": const_x,
        "constantY": const_y,
        "pearsonR": pearson_r,
        "pearsonP": pearson_p,
        "pearsonCiLow": ci_lo,
        "pearsonCiHigh": ci_hi,
        "spearmanRho": spearman_rho,
        "spearmanP": spearman_p,
        "kendallTau": kendall_tau,
        "kendallP": kendall_p,
        "xNormalityP": x_norm_p,
        "yNormalityP": y_norm_p,
        "normalityMethod": normality_method,
        "nonlinearityP": nonlin_p,
        "nonlinearityDetected": nonlin_detected,
        "influentialCount": influential,
        "clusterCount": cluster_count,
        "clusterSlope": cluster_slope,
        "clusterSe": cluster_se,
        "clusterP": cluster_p,
    }
    if distinct_x <= 20:
        uniq = np.sort(np.unique(x))
        result["groupDistributions"] = [
            _group_summary(
                f"{int(u)}" if float(u).is_integer() else f"{u:g}", y[x == u]
            )
            for u in uniq
        ]
    else:
        bins = min(15, max(5, int(math.sqrt(n))))
        edges = np.unique(np.quantile(x, np.linspace(0, 1, bins + 1)))
        binned = []
        for idx in range(len(edges) - 1):
            lo, hi = edges[idx], edges[idx + 1]
            mask = (x >= lo) & (x <= hi if idx == len(edges) - 2 else x < hi)
            if np.any(mask):
                vals = y[mask]
                binned.append(
                    {
                        "xMid": float(np.mean(x[mask])),
                        "xMin": float(lo),
                        "xMax": float(hi),
                        "yMean": float(np.mean(vals)),
                        "yMedian": float(np.median(vals)),
                        "n": int(np.sum(mask)),
                    }
                )
        result["binnedPoints"] = binned
    return result


def _run_group_test(data):
    from scipy import stats as sps

    groups = data["groups"]
    if not 2 <= len(groups) <= 30:
        raise ValueError("Invalid group count")
    arrays = []
    summaries = []
    for g in groups:
        arr = np.asarray(g["values"], dtype=float)
        if len(arr) < 2 or not np.isfinite(arr).all():
            raise ValueError("Each group needs at least 2 finite values")
        arrays.append(arr)
        summaries.append(_group_summary(g["label"], arr))
    if len(arrays) == 2:
        a, b = arrays
        t_res = sps.ttest_ind(a, b, equal_var=False)
        u_res = sps.mannwhitneyu(a, b, alternative="two-sided")
        n1, n2 = len(a), len(b)
        v1, v2 = np.var(a, ddof=1), np.var(b, ddof=1)
        pooled = math.sqrt(((n1 - 1) * v1 + (n2 - 1) * v2) / max(n1 + n2 - 2, 1))
        cohens_d = (np.mean(a) - np.mean(b)) / pooled if pooled > 0 else 0.0
        ci = t_res.confidence_interval()
        return {
            "family": "welch_t",
            "parametricStat": _clean_float(t_res.statistic),
            "parametricP": _clean_float(t_res.pvalue),
            "parametricLabel": "Welch's t",
            "nonparametricStat": _clean_float(u_res.statistic),
            "nonparametricP": _clean_float(u_res.pvalue),
            "nonparametricLabel": "Mann-Whitney U",
            "effectSize": _clean_float(cohens_d),
            "effectLabel": "Cohen's d",
            "df": _clean_float(t_res.df),
            "ciLow": _clean_float(ci.low),
            "ciHigh": _clean_float(ci.high),
            "groupDistributions": summaries,
        }
    f_res = sps.f_oneway(*arrays)
    k_res = sps.kruskal(*arrays)
    all_vals = np.concatenate(arrays)
    grand = np.mean(all_vals)
    ss_between = sum(len(a) * (np.mean(a) - grand) ** 2 for a in arrays)
    ss_total = np.sum((all_vals - grand) ** 2)
    eta_sq = ss_between / ss_total if ss_total > 0 else 0.0
    return {
        "family": "anova",
        "parametricStat": _clean_float(f_res.statistic),
        "parametricP": _clean_float(f_res.pvalue),
        "parametricLabel": "One-way ANOVA F",
        "nonparametricStat": _clean_float(k_res.statistic),
        "nonparametricP": _clean_float(k_res.pvalue),
        "nonparametricLabel": "Kruskal-Wallis H",
        "effectSize": _clean_float(eta_sq),
        "effectLabel": "Eta squared",
        "df": float(len(arrays) - 1),
        "ciLow": None,
        "ciHigh": None,
        "groupDistributions": summaries,
    }


def _run_contingency_test(data):
    from scipy import stats as sps

    table = np.asarray(data["table"], dtype=float)
    if table.ndim != 2 or min(table.shape) < 2 or np.any(table < 0):
        raise ValueError("Invalid contingency table")
    chi2, p, dof, expected = sps.chi2_contingency(table)
    total = int(np.sum(table))
    k = min(table.shape) - 1
    cramers_v = (
        math.sqrt(chi2 / (total * k)) if (total > 0 and k > 0 and chi2 >= 0) else None
    )
    fisher_p = None
    if table.shape == (2, 2):
        fisher_p = _clean_float(sps.fisher_exact(table).pvalue)
    return {
        "chi2": float(chi2),
        "pValue": float(p),
        "df": int(dof),
        "cramersV": _clean_float(cramers_v),
        "minExpected": float(np.min(expected)),
        "fisherP": fisher_p,
        "total": total,
    }


def _run_ols_regression(data):
    import statsmodels.api as sm
    from statsmodels.stats.diagnostic import het_breuschpagan
    from statsmodels.stats.stattools import durbin_watson, jarque_bera

    y = np.asarray(data["y"], dtype=float)
    names = data["features"]
    matrix = np.asarray(data["X"], dtype=float)
    if (
        matrix.ndim != 2
        or matrix.shape[0] != len(y)
        or matrix.shape[1] != len(names)
        or not 10 <= len(y) <= 50000
        or not (np.isfinite(y).all() and np.isfinite(matrix).all())
    ):
        raise ValueError("Invalid regression matrix")
    design = sm.add_constant(matrix, has_constant="add")
    fit = sm.OLS(y, design).fit()
    all_names = ["intercept", *names]
    coeffs = [
        {
            "term": str(name),
            "estimate": float(fit.params[i]),
            "se": float(fit.bse[i]),
            "t": float(fit.tvalues[i]),
            "pValue": float(fit.pvalues[i]),
        }
        for i, name in enumerate(all_names)
    ]
    bp_p = None
    try:
        bp_p = _clean_float(het_breuschpagan(fit.resid, design)[1])
    except (ValueError, np.linalg.LinAlgError):
        pass
    jb_p = _clean_float(jarque_bera(fit.resid)[1])
    return {
        "n": len(y),
        "rSquared": _clean_float(fit.rsquared),
        "adjRSquared": _clean_float(fit.rsquared_adj),
        "fStat": _clean_float(fit.fvalue),
        "fP": _clean_float(fit.f_pvalue),
        "durbinWatson": _clean_float(durbin_watson(fit.resid)),
        "jarqueBeraP": jb_p,
        "breuschPaganP": bp_p,
        "conditionNumber": _clean_float(fit.condition_number),
        "coefficients": coeffs,
    }


def _run_timeseries_anomaly(data):
    x = np.asarray(data["values"], dtype=float)
    if x.ndim != 1 or not 6 <= len(x) <= 1000 or not np.isfinite(x).all():
        raise ValueError("Invalid time series")
    period = int(data.get("period", 12) or 12)
    threshold = float(data.get("threshold", 3.5))
    seasonal = False
    seasonal_strength = None
    if period >= 4 and len(x) >= 2 * period:
        from statsmodels.tsa.seasonal import STL

        stl = STL(x, period=period, robust=True).fit()
        expected = stl.trend + stl.seasonal
        resid = stl.resid
        denom_var = np.var(stl.seasonal + stl.resid)
        seasonal_strength = (
            float(max(0.0, 1.0 - np.var(stl.resid) / denom_var))
            if denom_var > 0
            else 0.0
        )
        seasonal = True
        method = f"STL seasonal-trend decomposition (period={period}, robust MAD)"
    else:
        t = np.arange(len(x), dtype=float)
        slope, intercept = np.polyfit(t, x, 1)
        expected = intercept + slope * t
        resid = x - expected
        method = "Robust linear detrended residuals (modified z-score)"
    med = float(np.median(resid))
    mad = float(np.median(np.abs(resid - med)))
    scale = 1.4826 * mad
    scores = np.abs(resid - med) / scale if scale > 1e-12 else np.zeros_like(resid)
    return {
        "method": method,
        "seasonal": seasonal,
        "threshold": threshold,
        "seasonalStrength": _clean_float(seasonal_strength),
        "points": [
            {
                "observed": float(x[i]),
                "expected": float(expected[i]),
                "deviation": float(resid[i]),
                "score": float(scores[i]),
                "flagged": bool(scores[i] > threshold),
            }
            for i in range(len(x))
        ],
    }


def _run_seasonality(data):
    from scipy import stats as sps

    buckets = data["buckets"]
    if not buckets:
        raise ValueError("No seasonality buckets")
    all_vals = np.concatenate([np.asarray(b["values"], dtype=float) for b in buckets])
    overall = float(np.mean(all_vals))
    if not math.isfinite(overall):
        raise ValueError("Non-finite overall mean")
    indices = []
    valid_groups = []
    for b in buckets:
        arr = np.asarray(b["values"], dtype=float)
        if len(arr) >= 1:
            m = float(np.mean(arr))
            idx = (m / overall) if abs(overall) > 1e-12 else 0.0
            indices.append(
                {
                    "period": str(b["period"]),
                    "mean": m,
                    "index": float(idx),
                    "n": len(arr),
                }
            )
            if len(arr) >= 2:
                valid_groups.append(arr)
    min_cycles = min((b["n"] for b in indices), default=0)
    k_stat = k_p = None
    if len(valid_groups) >= 2:
        try:
            kr = sps.kruskal(*valid_groups)
            k_stat = _clean_float(kr.statistic)
            k_p = _clean_float(kr.pvalue)
        except ValueError:
            pass
    return {
        "periodCount": len(all_vals),
        "fullCycles": int(min_cycles),
        "sufficientHistory": bool(min_cycles >= 2),
        "kruskalStat": k_stat,
        "pValue": k_p,
        "indices": indices,
    }


def _run_ml_evaluate(data):
    from sklearn.ensemble import RandomForestClassifier, RandomForestRegressor
    from sklearn.metrics import accuracy_score, mean_absolute_error

    X = np.asarray(data["X"], dtype=float)
    y = np.asarray(data["y"], dtype=float)
    features = [str(f) for f in data["features"]]
    task = data["task"]
    seed = int(data.get("seed", 47))
    if (
        X.ndim != 2
        or len(y) != X.shape[0]
        or len(y) < 30
        or X.shape[1] != len(features)
    ):
        raise ValueError("Insufficient ML dataset")
    split = int(len(y) * 0.8)
    X_train, X_test = X[:split], X[split:]
    y_train, y_test = y[:split], y[split:]
    if task == "classification":
        unique, counts = np.unique(y_train, return_counts=True)
        majority = unique[int(np.argmax(counts))]
        base_score = float(accuracy_score(y_test, np.full_like(y_test, majority)))
        clf = RandomForestClassifier(
            n_estimators=48, max_depth=6, random_state=seed, n_jobs=1
        ).fit(X_train, y_train)
        pred = clf.predict(X_test)
        model_score = float(accuracy_score(y_test, pred))
        importances = clf.feature_importances_
        improves = model_score > base_score
        metric = "accuracy"
        name = "RandomForestClassifier (time-ordered 80/20)"
    else:
        base_pred = np.full_like(y_test, float(np.mean(y_train)))
        base_score = float(mean_absolute_error(y_test, base_pred))
        reg = RandomForestRegressor(
            n_estimators=48, max_depth=6, random_state=seed, n_jobs=1
        ).fit(X_train, y_train)
        pred = reg.predict(X_test)
        model_score = float(mean_absolute_error(y_test, pred))
        importances = reg.feature_importances_
        improves = model_score < base_score
        metric = "MAE"
        name = "RandomForestRegressor (time-ordered 80/20)"
    ranked = sorted(
        [
            {"feature": features[i], "importance": float(importances[i])}
            for i in range(len(features))
        ],
        key=lambda d: d["importance"],
        reverse=True,
    )
    return {
        "task": task,
        "splitStrategy": "chronological_80_20_holdout",
        "seed": seed,
        "rows": len(y),
        "baselineMetric": metric,
        "baselineScore": base_score,
        "modelName": name,
        "modelScore": model_score,
        "improvesOverBaseline": bool(improves),
        "featureImportances": ranked,
    }


def run(data):
    op = data["operation"]
    if op == "cv_check":
        return _run_cv_check(data)
    if op == "correlation_test":
        return _run_correlation_test(data)
    if op == "group_test":
        return _run_group_test(data)
    if op == "contingency_test":
        return _run_contingency_test(data)
    if op == "ols_regression":
        return _run_ols_regression(data)
    if op == "timeseries_anomaly":
        return _run_timeseries_anomaly(data)
    if op == "seasonality":
        return _run_seasonality(data)
    if op == "ml_evaluate":
        return _run_ml_evaluate(data)
    if op == "forecast_detailed":
        return _run_forecast(data, detailed=True)

    x = np.asarray(data["values"], dtype=float)
    if x.ndim != 1 or not 4 <= len(x) <= 1000 or not np.isfinite(x).all():
        raise ValueError("Invalid series")
    if op == "statistics":
        from scipy.stats import kurtosis, sem, skew, t, trim_mean

        delta = float(t.ppf(0.975, len(x) - 1) * sem(x))
        mean_val = float(x.mean())
        pop_sd = float(x.std(ddof=0))
        sample_sd = float(x.std(ddof=1))
        out = {
            "populationSD": pop_sd,
            "sampleSD": sample_sd,
            "trimmedMean10": float(trim_mean(x, 0.1)),
            "meanLow95": mean_val - delta,
            "meanHigh95": mean_val + delta,
            "iqr": float(np.percentile(x, 75) - np.percentile(x, 25)),
        }
        if mean_val > 1e-12:
            out["cvPopulation"] = float(100.0 * pop_sd / mean_val)
            out["cvSample"] = float(100.0 * sample_sd / mean_val)
        sk = _clean_float(skew(x))
        ku = _clean_float(kurtosis(x))
        if sk is not None:
            out["skewness"] = sk
        if ku is not None:
            out["kurtosis"] = ku
        return out
    if op == "forecast":
        return _run_forecast(data, detailed=False)
    raise ValueError("Unknown operation")


if __name__ == "__main__":
    print(json.dumps(run(json.load(sys.stdin)), allow_nan=False))
