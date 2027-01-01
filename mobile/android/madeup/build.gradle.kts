// A made-up answerer in place of the Rust core, for tests and until the real one is there.
plugins { alias(libs.plugins.kotlin.jvm) }
java { sourceCompatibility = JavaVersion.VERSION_17; targetCompatibility = JavaVersion.VERSION_17 }
kotlin { compilerOptions { jvmTarget = org.jetbrains.kotlin.gradle.dsl.JvmTarget.JVM_17; allWarningsAsErrors = true } }
dependencies {
    api(project(":logic"))
    testImplementation(libs.junit)
}
