# Security Policy

## Supported Versions

This project is currently experimental. Only the latest `main` branch is considered supported.

## Sensitive Data Warning

This project can store raw user/assistant conversation turns and local project context in `.memory/`.

Do not publish real runtime memory files:

- `.memory/events.jsonl`
- `.memory/memories.jsonl`
- `.memory/candidates.jsonl`
- `.memory/*.sqlite*`

These files are ignored by `.gitignore` by default.

## Reporting a Vulnerability

If you find a vulnerability or a privacy issue, please open a private security advisory on GitHub if available, or contact the maintainer privately.

Please avoid posting secrets, private conversation data, or exploit details in a public issue.

## Recommended Pre-Publish Checks

Before publishing, run checks similar to:

```bash
git status --short
grep -R "sk-" . --exclude-dir=.git --exclude-dir=.memory
grep -R "token" . --exclude-dir=.git --exclude-dir=.memory
grep -R "password" . --exclude-dir=.git --exclude-dir=.memory
grep -R "/Users/" . --exclude-dir=.git --exclude-dir=.memory
```
