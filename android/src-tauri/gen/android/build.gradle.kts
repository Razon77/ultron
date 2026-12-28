buildscript {
    repositories {
        google()
        mavenCentral()
    }
    dependencies {
        classpath("com.android.tools.build:gradle:9.3.1")
        classpath("org.jetbrains.kotlin:kotlin-gradle-plugin:2.4.21")
    }
}

allprojects {
    repositories {
        google()
        mavenCentral()
        // Official Sherpa-ONNX Android AAR releases (Apache-2.0, statically linked ONNX Runtime).
        ivy {
            url = uri("https://github.com/k2-fsa/sherpa-onnx/releases/download")
            patternLayout {
                artifact("v[revision]/[module]-[revision].[ext]")
            }
            metadataSources { artifact() }
            content {
                includeGroup("com.k2fsa.sherpa.onnx")
            }
        }
    }
}

tasks.register("clean").configure {
    delete("build")
}

