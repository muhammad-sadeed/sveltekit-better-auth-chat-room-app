Pod::Spec.new do |s|
  s.name           = 'BurbleNative'
  s.version        = '1.0.0'
  s.summary        = "Burble's calls and notifications"
  s.homepage       = 'https://burble.runs-on.dev'
  s.license        = 'UNLICENSED'
  s.author         = 'Burble'
  s.source         = { git: '' }
  s.platforms      = { :ios => '16.4' }
  s.swift_version  = '5.9'
  s.static_framework = true

  s.dependency 'ExpoModulesCore'
  # The version react-native-webrtc asks for: its audio session is one object for the whole app.
  s.dependency 'JitsiWebRTC'

  s.source_files = '*.swift'
  s.pod_target_xcconfig = { 'DEFINES_MODULE' => 'YES' }
end
