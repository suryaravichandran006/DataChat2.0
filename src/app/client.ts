export async function api<T>(action: string, body: object = {}): Promise<T> {
  const res = await fetch("/api/v1/" + action, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  const json = await res.json();
  if (!res.ok) throw new Error(json.error || "Request failed");
  return json.data;
}
