import { emptyGetters } from "../../frameworks/helpers";
import { Argument } from "../../objc/host";
import { floatsMethod } from "../../spritekit/host";
import { CiClass, type CoreImage } from "./host";

/** The one kind of detector iOS 7 has. */
export const FACE_DETECTOR = "CIDetectorTypeFace";
const RECT = [0, 0, 0, 0];
const POINT = [0, 0];

/**
 * CIDetector. Browsers have no face detector to rely on, so a detector answers what it does on a
 * device for a picture without faces: an empty array.
 */
export function installDetectors({ host }: CoreImage): void {
  host.hostClass(CiClass.Detector, "NSObject");
  host.hostClass(CiClass.Feature, "NSObject");
  host.hostClass(CiClass.FaceFeature, CiClass.Feature);
  host.method(CiClass.Detector, true, "detectorOfType:context:options:", (cls, args) => {
    const type = args(Argument.First);
    return type && host.text(type) === FACE_DETECTOR ? host.autorelease(host.alloc(cls)) : 0;
  });
  for (const selector of ["featuresInImage:", "featuresInImage:options:"])
    host.method(CiClass.Detector, false, selector, () => host.array([]));
  emptyGetters(host, CiClass.Feature, "type");
  floatsMethod(host, CiClass.Feature, false, "bounds", () => RECT);
  emptyGetters(
    host,
    CiClass.FaceFeature,
    `faceAngle hasFaceAngle hasLeftEyePosition hasMouthPosition hasRightEyePosition hasSmile
     hasTrackingFrameCount hasTrackingID leftEyeClosed rightEyeClosed trackingFrameCount trackingID`,
  );
  for (const selector of ["leftEyePosition", "mouthPosition", "rightEyePosition"])
    floatsMethod(host, CiClass.FaceFeature, false, selector, () => POINT);
}
