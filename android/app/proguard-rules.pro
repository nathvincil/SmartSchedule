# Add project specific ProGuard rules here.
# You can control the set of applied configuration files using the
# proguardFiles setting in build.gradle.
#
# For more details, see
#   http://developer.android.com/guide/developing/tools/proguard.html

# Capacitor keeps registered Plugin subclasses through its bundled rules. Keep
# the app's explicit registration/manifest entry points as well: these classes
# are looked up by name from JavaScript or Android XML rather than only through
# a direct Java reference.
-keep public class com.getfasti.app.MainActivity { public <init>(...); }
-keep public class com.getfasti.app.*Plugin { public <init>(...); }
-keep public class com.getfasti.app.*Widget { public <init>(...); }
-keep public class com.getfasti.app.PomodoroForegroundService { public <init>(...); }
-keep public class com.getfasti.app.BackgroundUploadPlugin$UploadWorker { public <init>(...); }

# Preserve reflection metadata used by Capacitor annotations and WorkManager.
-keepattributes RuntimeVisibleAnnotations,RuntimeInvisibleAnnotations,AnnotationDefault,InnerClasses,EnclosingMethod

# Facebook sign-in is not part of Fasti's provider set. The Firebase
# authentication plugin keeps an optional handler in its artifact, so R8 sees
# these references even though the Facebook SDK is intentionally not packaged.
-dontwarn com.facebook.**

# If your project uses WebView with JS, uncomment the following
# and specify the fully qualified class name to the JavaScript interface
# class:
#-keepclassmembers class fqcn.of.javascript.interface.for.webview {
#   public *;
#}

# Uncomment this to preserve the line number information for
# debugging stack traces.
#-keepattributes SourceFile,LineNumberTable

# If you keep the line number information, uncomment this to
# hide the original source file name.
#-renamesourcefileattribute SourceFile
