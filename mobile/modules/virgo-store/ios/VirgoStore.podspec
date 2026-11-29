Pod::Spec.new do |s|
  s.name           = 'VirgoStore'
  s.version        = '1.0.0'
  s.summary        = 'Sells Virgo plans as App Store subscriptions, through StoreKit 2.'
  s.description    = 'Loads the plans from the App Store, buys one for the signed-in account, restores, and hands every signed transaction to JavaScript for the server to check (docs/APPLE_SUBSCRIPTIONS.md).'
  s.license        = 'UNLICENSED'
  s.author         = 'Virgo'
  s.homepage       = 'https://virgo.ph'
  s.platforms      = { :ios => '15.1' }
  s.swift_version  = '5.9'
  s.source         = { git: '' }
  s.static_framework = true

  s.dependency 'ExpoModulesCore'
  s.frameworks = 'StoreKit'

  s.pod_target_xcconfig = {
    'DEFINES_MODULE' => 'YES',
    'SWIFT_COMPILATION_MODE' => 'wholemodule'
  }

  s.source_files = "**/*.{h,m,swift}"
end
