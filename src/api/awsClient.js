/**
 * Client for AWS API Gateway -> Step Functions -> Lambda -> DynamoDB backend.
 * Falls back gracefully when VITE_API_URL is not yet configured.
 */

const API_BASE = (import.meta.env.VITE_API_URL || '').replace(/\/$/, '');

export function hasAwsEndpoint() {
  return Boolean(API_BASE);
}

export async function runAwsReplanWorkflow(payload) {
  if (!API_BASE) {
    return {
      mode: 'local-preview',
      message: 'VITE_API_URL not set — solved locally using shared Lambda solver module.',
    };
  }

  const res = await fetch(`${API_BASE}/replan`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  if (!res.ok) {
    const errText = await res.text();
    throw new Error(`AWS Step Functions error (${res.status}): ${errText}`);
  }
  return res.json();
}
