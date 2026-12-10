# T3 Custom releases

T3 Custom is an unofficial fork. It uses `sakari119/t3code` for its update feed.
Official T3 Code keeps its own identifiers, storage, and update feed.

## Publish an update

1. Commit the source and run `vp run check:changed` against the previous release.
2. Start the **T3 Custom release** workflow on `main`.
3. Enter a new version such as `0.1.15-custom.202612101600`.
4. Inspect the draft release and the build logs.
5. Publish the draft after all required assets pass verification.

The workflow creates Windows NSIS installers, signed Android APKs, Linux CLI archives, update manifests, and checksums.
It never publishes a draft automatically. Publication exposes the desktop and Android updates together.
Each release must contain `latest.yml`, its Windows installer and blockmap, `android-update.json`, its APK, and `SHA256SUMS`.
Do not replace assets in a published release. Publish a newer version instead.

## Signing key

Android upgrades require the same application identifier and signing certificate.
The application identifier is `com.sakari119.t3custom`.
GitHub Actions reads `ANDROID_KEYSTORE_BASE64`, `ANDROID_KEYSTORE_PASSWORD`, and `ANDROID_KEY_ALIAS` from encrypted repository secrets.
Keep an offline backup of the signing key and its password. A lost key prevents upgrades to existing installations.
Never commit a signing key or password.
The initial Windows setup stores the key and protected password under `~/.t3-custom-signing`.
`android-password.dpapi` requires the same Windows account to decrypt it.
Export a portable backup before you replace that account or computer.

Windows builds remain unsigned until a Windows signing certificate is configured.
The installer can show a Windows reputation warning.

## Separate installations

Desktop stores server data in `~/.t3-custom` and Electron data in the `t3custom` profile.
The desktop command is `t3-custom`. It does not replace the official `t3` command.
Android uses a separate package and disables official Expo updates.
Android checks GitHub at launch and after a long background interval.
Settings, About, Check for updates also checks immediately.
Android requires permission to install APKs from this app and confirmation for each upgrade.

To move existing chats, stop the source client before a complete profile copy.
For a running database, use a read-only SQLite backup into the destination instead of copying active database files.
Keep the original profile and the old build until the new installation passes checks.
