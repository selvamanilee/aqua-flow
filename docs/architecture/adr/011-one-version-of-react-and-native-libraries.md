# 011 One version of React and of the native libraries

**Status:** accepted

**Decision.** `pnpm-workspace.yaml` overrides fix React, React DOM, Reanimated, Worklets and the Metro configuration to the versions that this Expo release was tested with. The mobile apps also name them directly, because peer dependencies that pnpm installs by itself ignore overrides.

**Consequences.** Upgrades happen together with an Expo upgrade: run `npx expo install --check` in both apps, then update the overrides. The same file raises two transitive libraries to fixed versions and lists two accepted audit findings with the reason.
