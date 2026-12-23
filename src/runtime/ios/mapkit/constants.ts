export const MapClass = {
  View: "MKMapView",
  Content: "_MKMapContentView",
  AnnotationView: "MKAnnotationView",
  PinView: "MKPinAnnotationView",
  UserLocation: "MKUserLocation",
  Camera: "MKMapCamera",
  Shape: "MKShape",
  MultiPoint: "MKMultiPoint",
  Polyline: "MKPolyline",
  Polygon: "MKPolygon",
  Circle: "MKCircle",
  TileOverlay: "MKTileOverlay",
  Renderer: "MKOverlayRenderer",
  OverlayView: "MKOverlayView",
  Placemark: "MKPlacemark",
  Item: "MKMapItem",
} as const;

export const MAP_ERROR_DOMAIN = "MKErrorDomain";
/** MKErrorCode. */
export const MapError = { Unknown: 1, ServerFailure: 2, PlacemarkNotFound: 4 } as const;
/** MKMapType. */
export const MapType = { Standard: 0, Satellite: 1, Hybrid: 2 } as const;
/** MKUserTrackingMode. */
export const Tracking = { None: 0, Follow: 1, FollowWithHeading: 2 } as const;
/** MKAnnotationViewDragState. */
export const DragState = { None: 0, Starting: 1, Dragging: 2, Canceling: 3, Ending: 4 } as const;
/** MKOverlayLevel. */
export const OverlayLevel = { AboveRoads: 0, AboveLabels: 1 } as const;
export const HALF = 0.5;
export const TWICE = 2;
