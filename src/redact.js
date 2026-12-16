// Stew Code keeps credentials away from the model.
// Every tool result is scrubbed before it becomes part of the conversation.

const PATTERNS = [
  { name: 'stew-key', re: /stew_live_[A-Za-z0-9]{12,}/g },
  { name: 'openai-key', re: /sk-[A-Za-z0-9_-]{16,}/g },
  { name: 'github-pat', re: /github_pat_[A-Za-z0-9_]{20,}/g },
  { name: 'github-token', re: /gh[pousr]_[A-Za-z0-9]{20,}/g },
  { name: 'npm-token', re: /npm_[A-Za-z0-9]{20,}/g },
  { name: 'aws-key', re: /AKIA[0-9A-Z]{16}/g },
  { name: 'slack-token', re: /xox[baprs]-[A-Za-z0-9-]{10,}/g },
  { name: 'stripe-key', re: /(?:sk|rk)_(?:live|test)_[A-Za-z0-9]{16,}/g },
  { name: 'google-key', re: /AIza[0-9A-Za-z_-]{30,}/g },
  { name: 'jwt', re: /eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/g },
  { name: 'bearer', re: /Bearer\s+[A-Za-z0-9._-]{20,}/g },
  { name: 'private-key', re: /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----/g },
];

export function redactSecrets(input) {
  if (typeof input !== 'string' || !input) return { text: input, count: 0 };
  let text = input;
  let count = 0;
  for (const { name, re } of PATTERNS) {
    text = text.replace(re, () => {
      count += 1;
      return `[redacted:${name} - secret withheld]`;
    });
  }
  return { text, count };
}
