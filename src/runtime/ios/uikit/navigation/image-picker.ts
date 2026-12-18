import { installInstanceValues } from "../../objc/instance-values";
import { installStructure } from "./structure";
import { NavigationClass, type NavigationHost } from "./host";

const CLASS = "UIImagePickerController";
/** NSTimeInterval a recording may last unless the app changes it. */
const DEFAULT_VIDEO_SECONDS = 10;
const IDENTITY_TRANSFORM = [1, 0, 0, 1, 0, 0] as const;
const CANCELLED = "imagePickerControllerDidCancel:";

/** UIImagePickerController with no camera and no photos: it cancels itself when shown. */
export function installImagePicker(
  host: NavigationHost,
  dealloc: (self: number) => Promise<void>,
): void {
  host.hostClass(CLASS, NavigationClass.Navigation);
  installInstanceValues(
    host,
    CLASS,
    {
      objects: ["mediaTypes", "cameraOverlayView"],
      words: {
        sourceType: 0,
        allowsEditing: 0,
        allowsImageEditing: 0,
        showsCameraControls: 1,
        cameraDevice: 0,
        cameraFlashMode: 0,
        cameraCaptureMode: 0,
        videoQuality: 0,
        delegate: 0,
      },
      doubles: { videoMaximumDuration: DEFAULT_VIDEO_SECONDS },
    },
    dealloc,
  );
  installStructure(host, CLASS, "cameraViewTransform", IDENTITY_TRANSFORM);
  for (const selector of [
    "isSourceTypeAvailable:",
    "isCameraDeviceAvailable:",
    "isFlashAvailableForCameraDevice:",
    "availableMediaTypesForSourceType:",
    "availableCaptureModesForCameraDevice:",
  ])
    host.method(CLASS, true, selector, () => 0);
  host.method(CLASS, false, "init", (self) => self);
  host.method(CLASS, false, "viewDidAppear:", async (self) => {
    const delegate = Number(await host.send(self, "delegate"));
    const handles =
      delegate &&
      (await host.send(delegate, "respondsToSelector:", [host.selector(CANCELLED)], true));
    const [receiver, selector, argument] = handles
      ? [delegate, CANCELLED, self]
      : [self, "dismissModalViewControllerAnimated:", 1];
    await host.send(receiver, "performSelector:withObject:afterDelay:", [
      host.selector(selector),
      argument,
      0,
      0,
    ]);
  });
  for (const selector of ["takePicture", "stopVideoCapture"])
    host.method(CLASS, false, selector, () => undefined);
  host.method(CLASS, false, "startVideoCapture", () => 0);
}
