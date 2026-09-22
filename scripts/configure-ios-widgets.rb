#!/usr/bin/env ruby

cocoapods_home = Dir["/opt/homebrew/Cellar/cocoapods/*/libexec"].sort.last
if cocoapods_home
  system_gems = "/Library/Ruby/Gems/#{RUBY_VERSION[/\A\d+\.\d+/]}.0"
  ENV["GEM_HOME"] = cocoapods_home
  ENV["GEM_PATH"] = [cocoapods_home, system_gems].join(File::PATH_SEPARATOR)
  Gem.clear_paths
end

begin
  require "xcodeproj"
rescue LoadError
  abort "xcodeproj is unavailable; install CocoaPods first"
end

project_path = File.expand_path("../ios/App/App.xcodeproj", __dir__)
project = Xcodeproj::Project.open(project_path)
app_target = project.targets.find { |target| target.name == "App" }
abort "App target not found" unless app_target

device_app_profile = ENV["FASTI_IOS_DEVICE_APP_PROFILE"]&.strip
device_widget_profile = ENV["FASTI_IOS_DEVICE_WIDGET_PROFILE"]&.strip
device_signing_identity = ENV["FASTI_IOS_DEVICE_SIGNING_IDENTITY"]&.strip || "Apple Distribution"
device_team = ENV["FASTI_IOS_DEVICE_TEAM"]&.strip
device_signing = !device_app_profile.to_s.empty? && !device_widget_profile.to_s.empty?
appstore_widget_profile = ENV["FASTI_IOS_APPSTORE_WIDGET_PROFILE"]&.strip
appstore_signing = !appstore_widget_profile.to_s.empty?

app_group = project.main_group.groups.find { |group| group.display_name == "App" }
abort "App source group not found" unless app_group

shared_group = project.main_group.groups.find { |group| group.display_name == "Shared" }
shared_group ||= project.main_group.new_group("Shared", "Shared")

bridge_ref = app_group.files.find { |file| file.path == "WidgetBridgePlugin.swift" }
bridge_ref ||= app_group.new_file("WidgetBridgePlugin.swift")
unless app_target.source_build_phase.files_references.include?(bridge_ref)
  app_target.source_build_phase.add_file_reference(bridge_ref)
end

widget_group = project.main_group.groups.find { |group| group.display_name == "FastiWidgets" }
widget_group ||= project.main_group.new_group("FastiWidgets", "FastiWidgets")

widget_target = project.targets.find { |target| target.name == "FastiWidgets" }
widget_target ||= project.new_target(:app_extension, "FastiWidgets", :ios, "15.0")

swift_ref = widget_group.files.find { |file| file.path == "FastiWidgets.swift" }
swift_ref ||= widget_group.new_file("FastiWidgets.swift")
unless widget_target.source_build_phase.files_references.include?(swift_ref)
  widget_target.source_build_phase.add_file_reference(swift_ref)
end

live_activity_ref = shared_group.files.find { |file| file.path == "PomodoroLiveActivity.swift" }
live_activity_ref ||= shared_group.new_file("PomodoroLiveActivity.swift")
[app_target, widget_target].each do |target|
  unless target.source_build_phase.files_references.include?(live_activity_ref)
    target.source_build_phase.add_file_reference(live_activity_ref)
  end
end

["Info.plist", "FastiWidgets.entitlements"].each do |name|
  widget_group.new_file(name) unless widget_group.files.any? { |file| file.path == name }
end

widget_target.add_system_framework("WidgetKit")
widget_target.add_system_framework("SwiftUI")
widget_target.add_system_framework("AppIntents")
widget_target.add_system_framework("ActivityKit")
app_target.add_system_framework("ActivityKit")

app_versions = app_target.build_configurations.to_h do |config|
  [config.name, {
    marketing: config.build_settings["MARKETING_VERSION"] || "1.0",
    build: config.build_settings["CURRENT_PROJECT_VERSION"] || "1",
    team: config.build_settings["DEVELOPMENT_TEAM"],
  }]
end

widget_target.build_configurations.each do |config|
  version = app_versions.fetch(config.name, app_versions.values.first)
  settings = config.build_settings
  settings["APPLICATION_EXTENSION_API_ONLY"] = "YES"
  settings["CODE_SIGN_ENTITLEMENTS"] = "FastiWidgets/FastiWidgets.entitlements"
  settings["CODE_SIGN_STYLE"] = "Automatic"
  settings["CURRENT_PROJECT_VERSION"] = version[:build]
  settings["DEFINES_MODULE"] = "YES"
  settings["GENERATE_INFOPLIST_FILE"] = "NO"
  settings["INFOPLIST_FILE"] = "FastiWidgets/Info.plist"
  settings["IPHONEOS_DEPLOYMENT_TARGET"] = "15.0"
  settings["LD_RUNPATH_SEARCH_PATHS"] = "$(inherited) @executable_path/Frameworks @executable_path/../../Frameworks"
  settings["MARKETING_VERSION"] = version[:marketing]
  settings["PRODUCT_BUNDLE_IDENTIFIER"] = "com.getfasti.app.widgets"
  settings["PRODUCT_NAME"] = "$(TARGET_NAME)"
  settings["SKIP_INSTALL"] = "YES"
  settings["SWIFT_EMIT_LOC_STRINGS"] = "YES"
  settings["SWIFT_VERSION"] = "5.0"
  settings["TARGETED_DEVICE_FAMILY"] = "1,2"
  settings["DEVELOPMENT_TEAM"] = version[:team] if version[:team]
  if device_signing && config.name == "Debug"
    settings["CODE_SIGN_STYLE"] = "Manual"
    settings["CODE_SIGN_IDENTITY"] = device_signing_identity
    settings["CODE_SIGN_IDENTITY[sdk=iphoneos*]"] = device_signing_identity
    settings["PROVISIONING_PROFILE_SPECIFIER"] = device_widget_profile
    settings["DEVELOPMENT_TEAM"] = device_team unless device_team.to_s.empty?
  elsif appstore_signing && config.name == "Release"
    settings["CODE_SIGN_STYLE"] = "Manual"
    settings["CODE_SIGN_IDENTITY"] = "Apple Distribution"
    settings["CODE_SIGN_IDENTITY[sdk=iphoneos*]"] = "Apple Distribution"
    settings["PROVISIONING_PROFILE_SPECIFIER"] = appstore_widget_profile
  end
end

if device_signing
  app_target.build_configurations.each do |config|
    next unless config.name == "Debug"

    settings = config.build_settings
    settings["CODE_SIGN_STYLE"] = "Manual"
    settings["CODE_SIGN_IDENTITY"] = device_signing_identity
    settings["CODE_SIGN_IDENTITY[sdk=iphoneos*]"] = device_signing_identity
    settings["PROVISIONING_PROFILE_SPECIFIER"] = device_app_profile
    settings["DEVELOPMENT_TEAM"] = device_team unless device_team.to_s.empty?
  end
end

app_target.add_dependency(widget_target) unless app_target.dependencies.any? { |dependency| dependency.target == widget_target }
embed_phase = app_target.copy_files_build_phases.find { |phase| phase.name == "Embed Foundation Extensions" }
embed_phase ||= app_target.new_copy_files_build_phase("Embed Foundation Extensions")
embed_phase.dst_subfolder_spec = "13"
unless embed_phase.files_references.include?(widget_target.product_reference)
  embed_phase.add_file_reference(widget_target.product_reference, true)
end

attributes = project.root_object.attributes["TargetAttributes"] ||= {}
attributes[widget_target.uuid] ||= {}
attributes[widget_target.uuid]["CreatedOnToolsVersion"] ||= "26.0"
attributes[widget_target.uuid]["ProvisioningStyle"] = (device_signing || appstore_signing) ? "Manual" : "Automatic"

project.save
puts "Configured FastiWidgets target and WidgetBridgePlugin."
