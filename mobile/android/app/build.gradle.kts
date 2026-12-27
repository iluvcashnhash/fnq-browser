import javax.inject.Inject

plugins {
    alias(libs.plugins.android)
    alias(libs.plugins.kotlin.compose)
}

android {
    namespace = "browser.fnq"
    compileSdk { version = release(37) { minorApiLevel = 2 } }
    buildToolsVersion = "37.0.0"
    defaultConfig {
        applicationId = "browser.fnq.FnQ"
        minSdk = 26
        targetSdk = 36
        versionCode = 1
        versionName = "0.1.0"
        testInstrumentationRunner = "browser.fnq.TestRunner"
    }
    // The engine is large, so an app holds it for one kind of chip. Phones have arm64, the emulator at GitHub has x64.
    flavorDimensions += "chip"
    productFlavors {
        create("arm64") { dimension = "chip"; ndk.abiFilters += "arm64-v8a" }
        create("x64") { dimension = "chip"; ndk.abiFilters += "x86_64" }
    }
    compileOptions { sourceCompatibility = JavaVersion.VERSION_17; targetCompatibility = JavaVersion.VERSION_17 }
    buildFeatures { compose = true }
    androidResources {
        // The usual pattern leaves out folders that begin with "_", and uBlock Origin keeps its words in `_locales`.
        ignoreAssetsPattern = "!.git:!.DS_Store:!*~"
        // The engine reads this file inside the app without unpacking it.
        noCompress += "ja"
        localeFilters += listOf("en", "ru")
    }
    sourceSets["main"].kotlin.directories += "src/madeupCore/kotlin"
    lint { warningsAsErrors = false; abortOnError = true; checkDependencies = false; error += "MissingTranslation"; disable += listOf("GradleDependency", "NewerVersionAvailable", "OldTargetApi") }
}

/** The icons and the stars of the computer's fnq, and uBlock Origin. */
abstract class SharedAssets : DefaultTask() {
    @get:Inject abstract val files: FileSystemOperations
    @get:Inject abstract val commands: ExecOperations
    @get:InputFiles @get:PathSensitive(PathSensitivity.NAME_ONLY) abstract val own: ConfigurableFileCollection
    @get:InputFile @get:PathSensitive(PathSensitivity.NAME_ONLY) abstract val blocker: RegularFileProperty
    @get:OutputDirectory abstract val target: DirectoryProperty

    @TaskAction fun make() {
        files.sync { from(own); into(target.dir("fnq")) }
        commands.exec { commandLine(blocker.get().asFile.path, target.dir("ublock").get().asFile.path) }
    }
}
val sharedAssets = tasks.register<SharedAssets>("sharedAssets") {
    val extension = rootDir.resolve("../../extension")
    own.from(listOf("icons/ui.svg", "icons/signs.svg", "lib/sky/stars.json", "lib/sky/LICENSE-stars.txt").map(extension::resolve))
    blocker = rootDir.resolve("tools/ublock.sh")
}
androidComponents.onVariants { it.sources.assets?.addGeneratedSourceDirectory(sharedAssets, SharedAssets::target) }

dependencies {
    implementation(project(":logic"))
    implementation(project(":madeup"))
    "arm64Implementation"(libs.geckoview.arm64)
    "x64Implementation"(libs.geckoview.x64)
    implementation(platform(libs.compose.bom))
    implementation(libs.compose.foundation)
    implementation(libs.compose.material3)
    implementation(libs.activity.compose)
    implementation(libs.core.ktx)
    implementation(libs.coroutines.android)
    androidTestImplementation(platform(libs.compose.bom))
    androidTestImplementation(libs.compose.test)
    debugImplementation(libs.compose.test.manifest)
    androidTestImplementation(libs.test.runner)
    androidTestImplementation(libs.test.junit)
    androidTestImplementation(libs.uiautomator)
}
