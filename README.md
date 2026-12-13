# DevHarness-AI

Open-source Android development workspace. Phase 1 is complete and validated. Phase 2 implements GitHub App authorization and repository/project management APIs and screens; using GitHub requires registering/configuring the App described in `backend/README.md`. AI execution and terminal sessions remain pending.

## Interface design requirements

Use a professional, functional, minimalist interface inspired by established IDEs. Functionality, stability, readability, and performance take priority, especially on Android phones.

- Use a professional dark theme by default and provide a working optional light theme.
- Keep navigation straightforward, typography legible, and workspace focused on repositories, files, code, terminals, and agents.
- Keep animations minimal and transitions fast.
- Do not use Liquid Glass or reintroduce it in any future phase. Do not use glass effects, decorative transparency, reflections, excessive shadows, unnecessary animation, or visual elements that reduce workspace.

Prioritize the interface in this order:

1. Project and file explorer
2. Code editor
3. AI programming chat
4. Real Linux terminal
5. Agent panel
6. GitHub integration
7. Build and tests
8. Operation history

## Repository layout

- `android/`: Kotlin, Jetpack Compose, Material 3 Android application, single module.
- `backend/`: independent Node.js/TypeScript API, WebSocket transport, PostgreSQL connection configuration, and AI provider contracts.
- `.github/workflows/`: Android and backend validation workflows.

## Android app

The Android app is configured for compile/target SDK 36, min SDK 26, Kotlin 2.2.21, Android Gradle Plugin 8.13.2, and Gradle 8.13. Gradle Wrapper is included and verifies the Gradle distribution SHA-256; CI also runs Gradle's official Wrapper JAR validation action. It uses JDK 17 for its supported build toolchain.

Open `android/` in Android Studio or build it with JDK 17 and Android SDK platform/build tools 36. Configure the HTTPS backend origin with a Gradle property or environment variable:

```sh
cd android
./gradlew :app:testDebugUnitTest :app:assembleDebug
```

Set `devharnessBackendUrl` or `DEVHARNESS_BACKEND_URL` to the real deployed HTTPS origin
when building an APK that should connect to GitHub. It must have no path, credentials,
query, or fragment. If unset, the app still builds, but GitHub authorization reports that
the backend is not configured and does not open a browser. There is no insecure HTTP
fallback. CI builds without a backend URL and does not embed a fictitious destination in
its APK artifact.

The initial navigation includes Home, Projects, Editor, AI Chat, Agents, Terminal, Files, GitHub, History, and Settings. GitHub screens connect to the configured backend; no connection or repository is shown as successful until the backend returns real data. GitHub bearer sessions remain in memory on Android and require reconnection after app process termination. Sections without functionality remain marked pending; no sample repository, terminal, AI response, or agent activity is simulated. Theme switching works for the current app session.

Repository and project search use the existing authenticated list endpoints and filter the returned real data on Android; the current backend does not expose separate text-search endpoints.

The Android UI is Compose-based; stateful app settings are held by a `ViewModel` and rendered by composables. Navigation and screens are contained in the single `:app` module.

`.github/workflows/android.yml` runs on pushes/PRs touching Android files and can be started manually from **Actions → Android validation → Run workflow**. It uses Temurin JDK 17, the checked-in Gradle 8.13 Wrapper, Android SDK 36/build-tools 36.0.0, runs `./gradlew :app:testDebugUnitTest :app:assembleDebug` from `android/`, and saves test XML reports when available.

After a successful run, open the run's **Artifacts** section and download `devharness-debug-apk`; unzip it to retrieve `app-debug.apk`. The `android-test-results` artifact contains XML reports when tests produced them. Artifacts expire after 7 days. These are CI test artifacts, not a release.

## Backend

Requires Node.js 22.14.0 or newer in the 22.x line and PostgreSQL supplied separately. No database or service is deployed by this repository.

```sh
cd backend
npm ci
cp .env.example .env
# Set DATABASE_URL to a PostgreSQL database you control.
npm run dev
```

The server binds to `127.0.0.1` by default. `GET /health` is a liveness check; `GET /ready` checks PostgreSQL connectivity. The `/ws` WebSocket endpoint currently accepts the transport handshake and then closes with an explicit “not implemented” status. To use GitHub from Android, configure the GitHub App and expose the backend through a TLS-terminating HTTPS endpoint; do not expose the unencrypted local listener publicly.

AI provider and Model Router interfaces are defined under `backend/src/ai`. The OpenCode adapter reports itself unavailable and does not execute commands.

Run backend checks with:

```sh
cd backend
npm ci
npm test
```

## Current implementation status

Implemented: Android navigation shell, dark/light session theme switch, GitHub authorization flow with CSRF state and PKCE, account/repository views, account-scoped project cloning, protected file reads, Git branches/history/diff/status, backend health/readiness endpoints, WebSocket scaffold, PostgreSQL pool configuration, AI provider/Model Router contracts, and backend tests. GitHub authorization and cloning remain unverified against GitHub until real GitHub App credentials and a reachable HTTPS backend are configured.

Pending: code editing, AI provider execution, OpenCode command execution, terminal sessions, agents, and persistent settings.

The backend CI workflow validates the Node.js service. Android compilation is verified by the Android GitHub Actions workflow on JDK 17 and Android SDK 36.
