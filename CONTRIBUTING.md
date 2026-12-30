# Contributing to Kavero Studio

Bug reports, documentation improvements and code contributions are welcome.

Before changing behavior, find the [decision owner and verification steps](documentation/development.md#architecture). Update the relevant entry when a responsibility moves.

## Get oriented

Read the [development guide](documentation/development.md) for setup, hot reload, architecture and commands. Read [upgrading](documentation/upgrading.md) before changing an existing database.

## Report a problem

Search existing issues first. Include the application commit, operating system, deployment method, reproduction steps, expected behavior and actual behavior. Include a focused screenshot or sanitized error when helpful. Never publish credentials or private user content. For sensitive findings, follow [security reporting guidance](documentation/security.md#reporting-a-security-concern).

## Propose a change

Discuss large changes in an issue before investing in a broad implementation. Keep pull requests focused and explain the user-visible problem, resulting behavior and verification. Include screenshots for UI changes and document configuration or migration requirements.

Run checks appropriate to your change:

```bash
pnpm run check:quality
pnpm test
pnpm build
```

The complete test suite requires **Node.js 24.11.1** for installer verification. See the development guide for focused tests. Documentation-only changes should verify links, commands and Markdown formatting; they do not require a production build.

## Documentation

Public documentation lives in `documentation/`; `docs/` is ignored by this repository. Keep the project README concise and link detailed guidance from the documentation index. Update relevant guides alongside behavior changes. Separate supported user workflows from experimental/internal tooling, and state hardware or licensing requirements where they affect a user's choice.
