// Everything that can be right or wrong without a phone.
plugins {
    alias(libs.plugins.kotlin.jvm)
    alias(libs.plugins.kotlin.serialization)
}
java { sourceCompatibility = JavaVersion.VERSION_17; targetCompatibility = JavaVersion.VERSION_17 }
kotlin { compilerOptions { jvmTarget = org.jetbrains.kotlin.gradle.dsl.JvmTarget.JVM_17; allWarningsAsErrors = true } }
dependencies {
    api(libs.serialization.json)
    implementation(libs.zxing)
    testImplementation(libs.junit)
}
// The tests read the icons and the stars of the computer's fnq.
tasks.test { systemProperty("fnq.extension", rootDir.resolve("../../extension").path); inputs.dir(rootDir.resolve("../../extension/icons")); inputs.dir(rootDir.resolve("tools/camera")) }
