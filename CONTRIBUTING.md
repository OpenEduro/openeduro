# Contributing to OpenEduro

Thank you for your interest in OpenEduro. Please read this page before opening an issue or a pull request.

## External pull requests are not accepted yet

OpenEduro is licensed under the [GNU AGPL-3.0](LICENSE). The maintainer also offers commercial editions, so every contribution must come with a signed **Contributor License Agreement (CLA)** that lets the maintainer distribute it under both licenses.

The CLA text is being prepared with a lawyer. **Until it is published here, external pull requests cannot be merged**, however small. Issues, bug reports and discussions are welcome now.

When the CLA is ready, this section will explain how to sign it. Signing is required once, before your first pull request is merged.

## Reporting bugs and security issues

- **Bugs and ideas:** open a GitHub issue with steps to reproduce, the expected result and the actual result.
- **Security issues:** do not open a public issue. Use GitHub's private vulnerability reporting for this repository.

## Development setup

Requirements: Node.js 24 (see `.nvmrc`), pnpm 12, Docker.

```bash
pnpm install
pnpm dev                   # Postgres in Docker + the Next.js dev server on http://localhost:3000
bash scripts/ci/local.sh   # the full check suite, the same one CI runs
```

## How we work

The full rules are in [`CLAUDE.md`](CLAUDE.md). In short:

- **Plan first.** Every change starts with a written plan that a maintainer approves.
- **Tests first.** Write a failing test, then the code. Every change ships Playwright e2e tests and manual test cases in `docs/test-cases/`.
- **Log the work.** Finished work is recorded in `docs/phases/`.
- **Keep the boundaries.** Modules don't import Next.js or each other's tables; nothing imports commercial code; every business table has `tenant_id` + Row-Level Security and an isolation test.
- **Licenses.** Dependencies must be permissively licensed; the license check in `scripts/ci/local.sh` enforces it.
- **Commits.** [Conventional Commits](https://www.conventionalcommits.org/) (`feat(courses): …`, `fix(payments): …`). English for code, comments and docs.
