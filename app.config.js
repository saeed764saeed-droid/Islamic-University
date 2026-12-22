const {
  withDangerousMod,
  withPlugins,
  withGradleProperties,
  withAppBuildGradle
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
    arm64: ["arm64-v8a"],
    arm32: ["armeabi-v7a"],
    both: ["armeabi-v7a", "arm64-v8a"]
  };

  if (!Object.prototype.hasOwnProperty.call(architectures, target)) {
    throw new Error(
      `Unsupported Android ABI target "${target}". ` +
      `ANDROID_ABI=${process.env.ANDROID_ABI || "(unset)"}, ` +
      `EAS_BUILD_PROFILE=${process.env.EAS_BUILD_PROFILE || "(unset)"}`
    );
  }

  return { target, abis: architectures[target] };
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

function withMirathAbiGradleProperties(config) {
  const selected = getAndroidArchitectures();
  config = withGradleProperties(config, (config) => {
    const props = config.modResults;
    const values = {
      reactNativeArchitectures: selected.abis.join(","),
      "android.enableMinifyInReleaseBuilds": "true",
      "android.enableShrinkResourcesInReleaseBuilds": "true"
    };
    for (const [key, value] of Object.entries(values)) {
      const existing = props.find((item) => item.type === "property" && item.key === key);
      if (existing) existing.value = value;
      else props.push({ type: "property", key, value });
    }
    return config;
  });
  return config;
}

function withMirathAppAbiFilters(config) {
  const selected = getAndroidArchitectures();
  return withAppBuildGradle(config, (config) => {
    let src = config.modResults.contents;
    const abiBlock = `ndk {\n            abiFilters ${selected.abis.map((abi) => `"${abi}"`).join(", ")}\n        }`;
    if (/abiFilters\s/.test(src)) {
      src = src.replace(/abiFilters\s+[^\n]+/g, `abiFilters ${selected.abis.map((abi) => `"${abi}"`).join(", ")}`);
    } else {
      const defaultConfig = /defaultConfig\s*\{/;
      if (!defaultConfig.test(src)) {
        throw new Error("Mirath ABI: defaultConfig block not found in android/app/build.gradle");
      }
      src = src.replace(defaultConfig, (match) => `${match}\n        ${abiBlock}`);
    }
    config.modResults.contents = src;
    console.log(
      `[Mirath Islam] app/build.gradle abiFilters=${selected.abis.join(",")}`
    );
    return config;
  });
}

function withGradleDownloadMirror(config) {
  return withDangerousMod(config, [
    "android",
    async (config) => {
      const wrapperFile = path.join(
        config.modRequest.platformProjectRoot,
        "gradle",
        "wrapper",
        "gradle-wrapper.properties"
      );
      let contents = await fs.promises.readFile(wrapperFile, "utf8");
      if (!/^distributionUrl=.*$/m.test(contents)) {
        throw new Error("Gradle distributionUrl not found");
      }
      contents = contents.replace(
        /^distributionUrl=.*$/m,
        "distributionUrl=https\\\\://downloads.gradle.org/distributions/gradle-8.14.3-bin.zip"
      );
      await fs.promises.writeFile(wrapperFile, contents, "utf8");
      return config;
    }
  ]);
}

module.exports = ({ config }) => {
  config = withMirathAbiGradleProperties(config);
  config = withMirathAppAbiFilters(config);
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
