const {
  withDangerousMod,
  withPlugins
} = require("expo/config-plugins");

const fs = require("fs");
const path = require("path");

function getAndroidArchitectures() {
  const profile = (process.env.EAS_BUILD_PROFILE || "").toLowerCase();
  const profileTarget = {
    "preview-arm64": "arm64",
    "preview-arm32": "arm32",
    "preview-both": "both",
    "preview": "both",
    "production": "both"
  }[profile];

  const target = (
    process.env.ANDROID_ABI ||
    profileTarget ||
    "both"
  ).toLowerCase();

  const architectures = {
    arm64: "arm64-v8a",
    arm32: "armeabi-v7a",
    both: "armeabi-v7a,arm64-v8a"
  };

  if (!Object.prototype.hasOwnProperty.call(architectures, target)) {
    throw new Error(
      `Unsupported Android ABI target "${target}". ` +
      `ANDROID_ABI=${process.env.ANDROID_ABI || "(unset)"}, ` +
      `EAS_BUILD_PROFILE=${process.env.EAS_BUILD_PROFILE || "(unset)"}`
    );
  }

  return { target, value: architectures[target] };
}

function setGradleProperty(contents, key, value) {
  const lines = contents.split(/\r?\n/);
  const prefix = key + "=";
  let found = false;

  const updated = lines.map((line) => {
    if (line.trim().startsWith(prefix)) {
      if (found) return null;
      found = true;
      return `${key}=${value}`;
    }
    return line;
  }).filter((line) => line !== null);

  if (!found) updated.push(`${key}=${value}`);
  return updated.join("\n").replace(/\n*$/, "\n");
}

function withGradleDownloadMirrorAndAbi(config) {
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

      let wrapperContents = await fs.promises.readFile(wrapperFile, "utf8");
      if (!/^distributionUrl=.*$/m.test(wrapperContents)) {
        throw new Error("Gradle distributionUrl not found");
      }
      wrapperContents = wrapperContents.replace(
        /^distributionUrl=.*$/m,
        "distributionUrl=https\\://downloads.gradle.org/distributions/gradle-8.14.3-bin.zip"
      );
      await fs.promises.writeFile(wrapperFile, wrapperContents, "utf8");

      const selected = getAndroidArchitectures();
      const gradlePropertiesFile = path.join(androidRoot, "gradle.properties");
      let gradleProperties = await fs.promises.readFile(
        gradlePropertiesFile,
        "utf8"
      );

      gradleProperties = setGradleProperty(
        gradleProperties,
        "reactNativeArchitectures",
        selected.value
      );
      gradleProperties = setGradleProperty(
        gradleProperties,
        "android.enableMinifyInReleaseBuilds",
        "true"
      );
      gradleProperties = setGradleProperty(
        gradleProperties,
        "android.enableShrinkResourcesInReleaseBuilds",
        "true"
      );

      await fs.promises.writeFile(
        gradlePropertiesFile,
        gradleProperties,
        "utf8"
      );

      const written = await fs.promises.readFile(gradlePropertiesFile, "utf8");
      if (!new RegExp(`^reactNativeArchitectures=${selected.value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`, "m").test(written)) {
        throw new Error("Failed to apply reactNativeArchitectures to gradle.properties");
      }

      console.log(
        `[Mirath Islam] ABI target=${selected.target}; ` +
        `reactNativeArchitectures=${selected.value}; ` +
        `EAS_BUILD_PROFILE=${process.env.EAS_BUILD_PROFILE || "(unset)"}`
      );

      return config;
    }
  ]);
}

module.exports = ({ config }) => {
  return withPlugins(
    withGradleDownloadMirrorAndAbi(config),
    [
      "@config-plugins/react-native-blob-util",
      "@config-plugins/react-native-pdf",
      "react-native-zip-archive",
      "./plugins/with-premium-screen-security"
    ]
  );
};
