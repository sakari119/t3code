const { withAppBuildGradle } = require("expo/config-plugins");

module.exports = function withGithubApkSigning(config) {
  return withAppBuildGradle(config, (next) => {
    if (next.modResults.language !== "groovy")
      throw new Error("APK signing requires Groovy Gradle.");
    next.modResults.contents += `
// A release must use the persistent distribution key, never Expo's debug key.
android {
    signingConfigs {
        distribution {
            def keyPath = System.getenv("T3CUSTOM_ANDROID_KEYSTORE")
            if (keyPath) storeFile file(keyPath)
            storePassword System.getenv("T3CUSTOM_ANDROID_KEYSTORE_PASSWORD")
            keyAlias System.getenv("T3CUSTOM_ANDROID_KEY_ALIAS")
            keyPassword System.getenv("T3CUSTOM_ANDROID_KEYSTORE_PASSWORD")
        }
    }
    buildTypes.release.signingConfig = signingConfigs.distribution
}
gradle.taskGraph.whenReady { graph ->
    if (graph.allTasks.any { it.name.toLowerCase().contains("release") } &&
        !System.getenv("T3CUSTOM_ANDROID_KEYSTORE")) {
        throw new GradleException("Release APK builds require the distribution signing key.")
    }
}
`;
    return next;
  });
};
