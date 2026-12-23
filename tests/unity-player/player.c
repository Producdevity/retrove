/*
 * An application that starts and draws its frames as the Xcode project Unity 3 and 4 generate
 * does: from a display link, from a loop that never returns to UIKit, and from a thread.
 */
#include <math.h>
#include <objc/message.h>
#include <objc/runtime.h>
#include <stdbool.h>
#include <stdlib.h>
#include <unistd.h>

#include "../c-system/check.h"

int failures;

typedef struct { float x, y, width, height; } Rect;
typedef const void *Reference;
extern Reference kCFRunLoopDefaultMode;
extern id NSDefaultRunLoopMode, kEAGLDrawablePropertyRetainedBacking, kEAGLDrawablePropertyColorFormat;
extern id kEAGLColorFormatRGBA8;
int CFRunLoopRunInMode(Reference mode, double seconds, bool once);
int UIApplicationMain(int count, char **arguments, id application, id delegate);
void glGenRenderbuffers(int, unsigned *);
void glGenFramebuffers(int, unsigned *);
void glBindRenderbuffer(unsigned, unsigned);
void glBindFramebuffer(unsigned, unsigned);
void glFramebufferRenderbuffer(unsigned, unsigned, unsigned, unsigned);
void glGetRenderbufferParameteriv(unsigned, unsigned, int *);
unsigned glCheckFramebufferStatus(unsigned);
void glClearColor(float, float, float, float);
void glClear(unsigned);
unsigned glGetError(void);
enum { RENDERBUFFER = 0x8d41, FRAMEBUFFER = 0x8d40, COLOR_ATTACHMENT = 0x8ce0, COMPLETE = 0x8cd5 };
enum { WIDTH = 0x8d42, HEIGHT = 0x8d43, COLOR_BUFFER = 0x4000 };
enum { ES2 = 2, HANDLED_SOURCE = 4, FRAMES = 5 };

#define SEND(type, ...) ((type(*)(id, SEL, ##__VA_ARGS__))objc_msgSend)
#define CALL(receiver, selector) SEND(id)((id)(receiver), sel_getUid(selector))
#define PASS(receiver, selector, type, value) SEND(id, type)((id)(receiver), sel_getUid(selector), value)
#define AFTER(receiver, method) \
  SEND(void, SEL, id, double)(receiver, sel_getUid("performSelector:withObject:afterDelay:"), sel_getUid(method), nil, 0)
#define ON_MAIN(receiver, method) \
  SEND(void, SEL, id, BOOL)(receiver, sel_getUid("performSelectorOnMainThread:withObject:waitUntilDone:"), \
                            sel_getUid(method), nil, YES)

static id window, view, context, displayLink, timer;
static unsigned framebuffer, renderbuffer;
static int frames, active, ticks, threaded;

static id text(const char *characters) {
  return PASS(objc_getClass("NSString"), "stringWithUTF8String:", const char *, characters);
}
static Rect bounds(id object) {
  Rect rect;
  ((void (*)(Rect *, id, SEL))objc_msgSend_stret)(&rect, object, sel_getUid("bounds"));
  return rect;
}

static void createSurface(void) {
  id layer = CALL(view, "layer");
  id keys[] = {kEAGLDrawablePropertyRetainedBacking, kEAGLDrawablePropertyColorFormat};
  id values[] = {PASS(objc_getClass("NSNumber"), "numberWithBool:", BOOL, NO), kEAGLColorFormatRGBA8};
  id properties = SEND(id, id *, id *, unsigned)(
      (id)objc_getClass("NSDictionary"), sel_getUid("dictionaryWithObjects:forKeys:count:"), values, keys, 2);
  CHECK(CALL(layer, "class") == (id)objc_getClass("CAEAGLLayer"));
  PASS(layer, "setOpaque:", BOOL, YES);
  PASS(layer, "setDrawableProperties:", id, properties);
  context = PASS(CALL(objc_getClass("EAGLContext"), "alloc"), "initWithAPI:", unsigned, ES2);
  CHECK(context && SEND(BOOL, id)((id)objc_getClass("EAGLContext"), sel_getUid("setCurrentContext:"), context));
  glGenRenderbuffers(1, &renderbuffer);
  glBindRenderbuffer(RENDERBUFFER, renderbuffer);
  CHECK(SEND(BOOL, unsigned, id)(context, sel_getUid("renderbufferStorage:fromDrawable:"), RENDERBUFFER, layer));
  glGenFramebuffers(1, &framebuffer);
  glBindFramebuffer(FRAMEBUFFER, framebuffer);
  glFramebufferRenderbuffer(FRAMEBUFFER, COLOR_ATTACHMENT, RENDERBUFFER, renderbuffer);
  int width = 0, height = 0;
  glGetRenderbufferParameteriv(RENDERBUFFER, WIDTH, &width);
  glGetRenderbufferParameteriv(RENDERBUFFER, HEIGHT, &height);
  Rect size = bounds(view);
  float scale = SEND(float)(view, sel_getUid("contentScaleFactor"));
  CHECK(width == size.width * scale && height == size.height * scale);
  CHECK(glCheckFramebufferStatus(FRAMEBUFFER) == COMPLETE);
}

static void draw(id self, SEL command) {
  CHECK(CALL(objc_getClass("EAGLContext"), "currentContext") == context);
  glBindFramebuffer(FRAMEBUFFER, framebuffer);
  glClearColor(0, frames / 100.0f, 0, 1);
  glClear(COLOR_BUFFER);
  glBindRenderbuffer(RENDERBUFFER, renderbuffer);
  CHECK(SEND(BOOL, unsigned)(context, sel_getUid("presentRenderbuffer:"), RENDERBUFFER));
  CHECK(glGetError() == 0);
  frames++;
}
/* What Unity does between frames to let UIKit deliver touches. */
static void handleEvents(void) {
  while (CFRunLoopRunInMode(kCFRunLoopDefaultMode, 0.002, true) == HANDLED_SOURCE) {}
}
static void tick(id self, SEL command, id source) { ticks++; }

static void repaint(id self, SEL command) {
  PASS(displayLink, "setPaused:", BOOL, YES);
  handleEvents();
  PASS(displayLink, "setPaused:", BOOL, NO);
  draw(self, command);
  if (frames < FRAMES) return;
  CALL(displayLink, "invalidate");
  AFTER(self, "pump");
}
static void pump(id self, SEL command) {
  int before = ticks;
  double end = SEND(double)(CALL(objc_getClass("NSProcessInfo"), "processInfo"), sel_getUid("systemUptime")) + 5;
  while (frames < 2 * FRAMES || ticks < before + 3) {
    draw(self, command);
    handleEvents();
    if (SEND(double)(CALL(objc_getClass("NSProcessInfo"), "processInfo"), sel_getUid("systemUptime")) > end) break;
  }
  CHECK(ticks >= before + 3);
  frames = 0;
  SEND(void, SEL, id, id)((id)objc_getClass("NSThread"), sel_getUid("detachNewThreadSelector:toTarget:withObject:"),
                          sel_getUid("renderThread:"), self, nil);
}
static void renderThread(id self, SEL command, id argument) {
  id pool = CALL(CALL(objc_getClass("NSAutoreleasePool"), "alloc"), "init");
  threaded = !SEND(BOOL)((id)objc_getClass("NSThread"), sel_getUid("isMainThread"));
  for (int k = 0; k < FRAMES; k++) {
    ON_MAIN(self, "draw");
    CHECK(frames == k + 1);
    usleep(2000);
  }
  CALL(pool, "drain");
  ON_MAIN(self, "finish");
}
static void finish(id self, SEL command) {
  CHECK(threaded && active == 1);
  CALL(timer, "invalidate");
  printf("finished\n");
  exit(failures);
}

static void startRendering(id self, SEL command) {
  displayLink = SEND(id, id, SEL)((id)objc_getClass("CADisplayLink"), sel_getUid("displayLinkWithTarget:selector:"),
                                  self, sel_getUid("repaint"));
  PASS(displayLink, "setFrameInterval:", int, 1);
  SEND(void, id, id)(displayLink, sel_getUid("addToRunLoop:forMode:"), CALL(objc_getClass("NSRunLoop"), "currentRunLoop"),
                     NSDefaultRunLoopMode);
  timer = SEND(id, double, id, SEL, id, BOOL)(
      (id)objc_getClass("NSTimer"), sel_getUid("scheduledTimerWithTimeInterval:target:selector:userInfo:repeats:"), 0.004,
      self, sel_getUid("tick:"), nil, YES);
}
static BOOL launch(id self, SEL command, id application, id options) {
  Rect screen = bounds(CALL(objc_getClass("UIScreen"), "mainScreen"));
  id controller = CALL(CALL(objc_getClass("UIViewController"), "alloc"), "init");
  window = PASS(CALL(objc_getClass("UIWindow"), "alloc"), "initWithFrame:", Rect, screen);
  view = PASS(CALL(objc_getClass("PlayerView"), "alloc"), "initWithFrame:", Rect, screen);
  PASS(application, "setStatusBarHidden:", BOOL, YES);
  PASS(application, "setIdleTimerDisabled:", BOOL, YES);
  PASS(controller, "setWantsFullScreenLayout:", BOOL, YES);
  PASS(controller, "setView:", id, view);
  PASS(window, "setRootViewController:", id, controller);
  CALL(window, "makeKeyAndVisible");
  createSurface();
  AFTER(self, "startRendering");
  return YES;
}
static void becameActive(id self, SEL command, id application) { active++; }
static id layerClass(id self, SEL command) { return (id)objc_getClass("CAEAGLLayer"); }

int main(int count, char **arguments) {
  id pool = CALL(CALL(objc_getClass("NSAutoreleasePool"), "alloc"), "init");
  Class surface = objc_allocateClassPair(objc_getClass("UIView"), "PlayerView", 0);
  Class controller = objc_allocateClassPair(objc_getClass("NSObject"), "PlayerController", 0);
  objc_registerClassPair(surface);
  CHECK(class_addMethod(object_getClass((id)surface), sel_getUid("layerClass"), (IMP)layerClass, "#@:"));
  struct { const char *name; IMP body; const char *types; } methods[] = {
    {"application:didFinishLaunchingWithOptions:", (IMP)launch, "c@:@@"},
    {"applicationDidBecomeActive:", (IMP)becameActive, "v@:@"},
    {"startRendering", (IMP)startRendering, "v@:"},
    {"repaint", (IMP)repaint, "v@:"},
    {"pump", (IMP)pump, "v@:"},
    {"draw", (IMP)draw, "v@:"},
    {"tick:", (IMP)tick, "v@:@"},
    {"renderThread:", (IMP)renderThread, "v@:@"},
    {"finish", (IMP)finish, "v@:"},
  };
  for (unsigned k = 0; k < sizeof methods / sizeof *methods; k++)
    CHECK(class_addMethod(controller, sel_getUid(methods[k].name), methods[k].body, methods[k].types));
  objc_registerClassPair(controller);
  int result = UIApplicationMain(count, arguments, nil, text("PlayerController"));
  CALL(pool, "release");
  return result;
}
