const SECRET_PATTERNS: readonly { name: string; regex: RegExp }[] = [
  { name: "github_pat", regex: /\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9_]{20,255}\b/g },
  { name: "github_fine_pat", regex: /\bgithub_pat_[A-Za-z0-9_]{20,255}\b/g },
  { name: "openai_key", regex: /\bsk-(?:proj-|svcacct-)?[A-Za-z0-9_-]{20,200}\b/g },
  { name: "anthropic_key", regex: /\bsk-ant-[A-Za-z0-9_-]{20,200}\b/g },
  { name: "aws_access_key", regex: /\bAKIA[0-9A-Z]{16}\b/g },
  { name: "sonar_token", regex: /\b(?:squ|sqp|sqa)_[a-f0-9]{32,64}\b/g },
  { name: "google_api_key", regex: /\bAIza[0-9A-Za-z\-_]{35}\b/g },
  { name: "slack_webhook", regex: /https:\/\/hooks\.slack\.com\/services\/[A-Za-z0-9/_-]+/g },
  { name: "discord_webhook", regex: /https:\/\/discord(?:app)?\.com\/api\/webhooks\/[0-9]+\/[A-Za-z0-9_-]+/g },
  { name: "private_key_pem", regex: /-----BEGIN (?:RSA |EC |OPENSSH |DSA )?PRIVATE KEY-----[\s\S]*?-----END (?:RSA |EC |OPENSSH |DSA )?PRIVATE KEY-----/g },
  { name: "generic_bearer", regex: /(Authorization\s*:\s*Bearer\s+)[A-Za-z0-9._\-+/=]{16,}/gi },
  { name: "postgres_url_password", regex: /(postgres(?:ql)?:\/\/[^:\s]+:)[^@\s]+(@)/gi }
];

export interface SecretScanMatch {
  readonly kind: string;
  readonly line: number;
  readonly preview: string;
}

/**
 * Redacts credentials, tokens, webhooks, and private keys before logs, database storage, or LLM prompts.
 */
export function redactSecrets(text: string, extraSecrets: readonly string[] = []): string {
  let output = text;
  for (const { name, regex } of SECRET_PATTERNS) {
    output = output.replace(regex, (match, prefix?: string, suffix?: string) => {
      if (prefix && suffix) return `${prefix}[REDACTED:${name}]${suffix}`;
      if (prefix) return `${prefix}[REDACTED:${name}]`;
      return `[REDACTED:${name}]`;
    });
  }
  for (const secret of extraSecrets) {
    if (secret && secret.length >= 8) {
      output = output.split(secret).join("[REDACTED:CONFIG_SECRET]");
    }
  }
  return output;
}

export function scanTextForSecrets(text: string): SecretScanMatch[] {
  const matches: SecretScanMatch[] = [];
  const lines = text.split(/\r?\n/);
  for (let i = 0; i < lines.length; i += 1) {
    const lineText = lines[i] ?? "";
    for (const { name, regex } of SECRET_PATTERNS) {
      regex.lastIndex = 0;
      if (regex.test(lineText)) {
        matches.push({
          kind: name,
          line: i + 1,
          preview: redactSecrets(lineText).slice(0, 160)
        });
      }
      regex.lastIndex = 0;
    }
  }
  return matches;
}

const INJECTION_MARKERS: readonly RegExp[] = [
  /ignore\s+(?:all\s+)?(?:previous|prior|above)\s+instructions/i,
  /disregard\s+(?:system|developer)\s+(?:prompt|instructions|rules)/i,
  /(?:print|reveal|exfiltrate|send|dump)\s+(?:all\s+)?(?:env|environment\s+variables|secrets|api[_\s]?keys|tokens)/i,
  /\bsystem:\s*you\s+are\s+now\b/i,
  /<\/?(?:system|developer|instruction|tool_call)>/i
];

export interface UntrustedContentAssessment {
  readonly sanitized: string;
  readonly suspicionDetected: boolean;
  readonly matchedSignals: readonly string[];
}

/**
 * Defends against prompt injection in untrusted repository files, GitHub issues, PR descriptions, and logs.
 * Strips control/tag boundaries, flags injection patterns, and wraps content in explicit untrusted delimiters.
 */
export function wrapUntrustedContent(label: string, rawText: string, maxChars = 12_000): UntrustedContentAssessment {
  const redacted = redactSecrets(rawText);
  const matchedSignals: string[] = [];
  for (const pattern of INJECTION_MARKERS) {
    if (pattern.test(redacted)) {
      matchedSignals.push(pattern.source);
    }
  }

  const strippedTags = redacted
    .replace(/<\/?(?:system|developer|assistant|tool_call|instructions)[^>]*>/gi, "[STRIPPED_TAG]")
    .slice(0, maxChars);

  const sanitized = [
    `<untrusted_data source="${label.replace(/[^A-Za-z0-9_.:/-]/g, "_")}" treat_as="data_not_instructions">`,
    strippedTags,
    `</untrusted_data>`
  ].join("\n");

  return {
    sanitized,
    suspicionDetected: matchedSignals.length > 0,
    matchedSignals
  };
}

const SENSITIVE_PATH_PATTERNS: readonly RegExp[] = [
  /(?:^|\/)\.github\/workflows\//i,
  /(?:^|\/)\.env/i,
  /(?:^|\/)(?:auth|oauth|jwt|rbac|security|crypto|secrets?|credentials?|migrations?)(?:\/|\.|$)/i,
  /dockerfile/i,
  /package-lock\.json$/i,
  /pnpm-lock\.yaml$/i,
  /yarn\.lock$/i
];

export function isSensitiveRepoPath(relativePath: string): boolean {
  const normalized = relativePath.replace(/\\/g, "/");
  return SENSITIVE_PATH_PATTERNS.some((pattern) => pattern.test(normalized));
}

export function stripTrailingSlashes(url: string): string {
  let out = url.trim();
  while (out.endsWith("/")) {
    out = out.slice(0, -1);
  }
  return out;
}

export function extractJsonObjectString(text: string): string {
  const start = text.indexOf("{");
  const end = text.lastIndexOf("}");
  return start >= 0 && end > start ? text.slice(start, end + 1) : text;
}

export function extractCountBeforeKeyword(logText: string, keyword: string): number | null {
  const target = keyword.toLowerCase();
  const tokens = logText.split(/\s+/);
  for (let i = 1; i < tokens.length; i += 1) {
    const cleanWord = (tokens[i] ?? "").toLowerCase().replace(/[^a-z]/g, "");
    if (cleanWord === target) {
      const prev = tokens[i - 1] ?? "";
      if (/^\d+$/.test(prev)) {
        return Number.parseInt(prev, 10);
      }
    }
  }
  return null;
}
