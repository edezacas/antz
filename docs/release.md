# Release antz

Use the version in `package.json` for the npm package and the corresponding
Git tag. The intended package is `@edezacas/antz`, with the `antz` executable
and compiled JavaScript. The companion skill is distributed through the skills
installer from the same Git tag.

## Verify the candidate

Start from the reviewed checkout. Build and test on a supported Node version.

```sh
npm ci
npm test
antz_package=$(npm pack --silent)
npm run test:package -- "$antz_package"
```

The package check installs the tarball into a temporary npm prefix, then runs the
installed executable in a separate project. It checks help, version, config
editing and native routing. Run the separate live Claude and Codex suites when
release changes affect either integration. Those suites require authenticated
harnesses.

## Publish the reviewed package

Use an npm account with publish access to the `edezacas` scope and 2FA enabled.
After publication is approved, tag the candidate and publish the exact tarball
that passed the package check. For the first release the tag is `v0.1.0`.

```sh
git tag -a v0.1.0 -m 'Release antz 0.1.0'
npm publish "./$antz_package" --access public
```

Verify the registry version and repeat the installed-package check using the
published tarball. Push the version tag and use it for the GitHub release notes.
For a release-pinned Claude Code installation, give users these commands.

```sh
npm install -g @edezacas/antz@0.1.0
npx skills add edezacas/antz@v0.1.0 --skill antz -a claude-code -g
antz --version
antz config
```

When automating releases, keep the same checks and publish step. npm Trusted
Publishing can authorize a specific GitHub Actions workflow through OIDC.
[Publishing a public scoped package](https://docs.npmjs.com/creating-and-publishing-scoped-public-packages/)
· [npm Trusted Publishing](https://docs.npmjs.com/trusted-publishers/)
