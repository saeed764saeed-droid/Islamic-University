 
const {
  withDangerousMod,
  withPlugins
} = require("expo/config-plugins");

const fs = require("fs");
const path = require("path");

function withGradleDownloadMirror(config) {
  return withDangerousMod(config, [
    "android",
    async (config) => {
      const androidRoot = config.modRequest.platformProjectRoot;
      const wrapperFile = path.join(
        androidRoot,
        "gradle",
        "wrapper",
        "gradle-wrapper.properties"
      );

      let wrapperContents = await fs.promises.readFile(
        wrapperFile,
        "utf8"
      );

      if (!/^distributionUrl=.*$/m.test(wrapperContents)) {
        throw new Error("Gradle distributionUrl not found");
      }

      wrapperContents = wrapperContents.replace(
        /^distributionUrl=.*$/m,
        "distributionUrl=https\\://downloads.gradle.org/distributions/gradle-8.14.3-bin.zip"
      );

      await fs.promises.writeFile(
        wrapperFile,
        wrapperContents,
        "utf8"
      );

      // Reduce APK size: keep ARM phone architectures and shrink release code/resources.
      const gradlePropertiesFile = path.join(androidRoot, "gradle.properties");
      let gradleProperties = await fs.promises.readFile(
        gradlePropertiesFile,
        "utf8"
      );

      const optimizedProperties = {
        reactNativeArchitectures: "armeabi-v7a,arm64-v8a",
        "android.enableMinifyInReleaseBuilds": "true",
        "android.enableShrinkResourcesInReleaseBuilds": "true"
      };

      const propertyLines = gradleProperties.split(/\\r?\\n/);
      for (const [key, value] of Object.entries(optimizedProperties)) {
        const prefix = key + "=";
        const existingIndex = propertyLines.findIndex((line) =>
          line.startsWith(prefix)
        );
        if (existingIndex >= 0) {
          propertyLines[existingIndex] = prefix + value;
        } else {
          propertyLines.push(prefix + value);
        }
      }
      gradleProperties = propertyLines.join("\\n") + "\\n";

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
