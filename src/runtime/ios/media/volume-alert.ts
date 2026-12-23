/** The system's volume alert has no volume to set in a page, so it never becomes visible. */
export const volumeAlertFunctions = () => ({
  _MPVolumeSettingsAlertShow: () => undefined,
  _MPVolumeSettingsAlertHide: () => undefined,
  _MPVolumeSettingsAlertIsVisible: () => 0,
});
