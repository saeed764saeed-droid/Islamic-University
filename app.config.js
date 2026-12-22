const {
  withDangerousMod,
  withPlugins
} = require("expo/config-plugins");

const fs = require("fs");
const path = require("path");

// Select Android CPU architectures per EAS build profile.
// Supported values: arm64, arm32, both. Default keeps both ARM variants.
function getAndroidArchitectures() {
  const target = (process.env.ANDROID_ABI || "both").toLowerCase();

  const architectures = {
    arm64: "arm64-v8a",
    arm32: "armeabi-v7a",
    both: "armeabi-v7a,arm64-v8a"
  };

  if (!Object.prototype.hasOwnProperty.call(architectures, target)) {
    throw new Error(
      `Unsupported ANDROID_ABI "${target}". Use arm64, arm32, or both.`
    );
  }

  return architectures[target];
}

function withGradleDownloadMirror(config) {
  return withDangerousMod(config, [
    "android",
    async (config) => {
      const androidRoot = config.modRequest.platformProjectRoot;

      // Keep the existing Gradle download mirror.
      const wrapperFile = path.join(
        androidRoot,
        "gradle",
        "wrapper",
        "gradle-wrapper.properties"
      );

      let wrapperContents = await fs.promises.readFile(wrapperFile, "utf8");

      if (!/^distributionUrl=.*$/m.test(wrapperContents)) {
        throw new Error("Gradle distributionUrl not found");
      }

      wrapperContents = wrapperContents.replace(
        /^distributionUrl=.*$/m,
        "distributionUrl=https\\://downloads.gradle.org/distributions/gradle-8.14.3-bin.zip"
      );

      await fs.promises.writeFile(wrapperFile, wrapperContents, "utf8");

      // Android phones only: keep 32-bit and 64-bit ARM.
      // iOS builds are not changed by this Android-only mod.
      const gradlePropertiesFile = path.join(androidRoot, "gradle.properties");
      let gradleProperties = await fs.promises.readFile(
        gradlePropertiesFile,
        "utf8"
      );

      const optimizedProperties = {
        reactNativeArchitectures: getAndroidArchitectures(),
        "android.enableMinifyInReleaseBuilds": "true",
        "android.enableShrinkResourcesInReleaseBuilds": "true"
      };

      // Split on actual newline characters and replace/add each property.
      const propertyLines = gradleProperties.split(/\r?\n/);
      for (const [key, value] of Object.entries(optimizedProperties)) {
        const prefix = key + "=";
        const existingIndex = propertyLines.findIndex((line) =>
          line.trim().startsWith(prefix)
        );
        if (existingIndex >= 0) {
          propertyLines[existingIndex] = prefix + value;
        } else {
          propertyLines.push(prefix + value);
        }
      }

      gradleProperties = propertyLines.join("\n").replace(/\n*$/, "\n");
      await fs.promises.writeFile(
        gradlePropertiesFile,
        gradleProperties,
        "utf8"
      );

      return config;
    }
  ]);
}

module.exports = ({ config }) => {
  return withPlugins(
    withGradleDownloadMirror(config),
    [
      "@config-plugins/react-native-blob-util",
      "@config-plugins/react-native-pdf",
      "react-native-zip-archive",
      "./plugins/with-premium-screen-security"
    ]
  );
};
