// cfide_mac.m — native macOS shell for the cfide web app.
//
// Embeds dist/ in the .app bundle, starts the cfide Node server on a free
// loopback port with the bundled cfabric, then shows the UI in a WKWebView.
//
// Build: make -f apps/mac/Makefile   (from the repo root)

#import <Cocoa/Cocoa.h>
#import <WebKit/WebKit.h>

// A transparent sibling above WebKit gets the original mouseDown even when
// the window is inactive. The page reports layout changes, never hover state.
@interface CFIDeTitlebar : NSView <WKScriptMessageHandler>
@property(nonatomic, copy) NSArray<NSValue *> *rects;
@end

@implementation CFIDeTitlebar
- (BOOL)isFlipped { return YES; }
- (BOOL)acceptsFirstMouse:(NSEvent *)event { return YES; }

- (void)userContentController:(WKUserContentController *)ucc
      didReceiveScriptMessage:(WKScriptMessage *)message {
  if (!message.frameInfo.mainFrame || ![message.body isKindOfClass:NSArray.class]) return;
  NSMutableArray *rects = [NSMutableArray array];
  for (NSArray *box in message.body) {
    if (![box isKindOfClass:NSArray.class] || box.count != 4) return;
    for (id n in box) if (![n isKindOfClass:NSNumber.class]) return;
    NSRect rect = NSMakeRect([box[0] doubleValue], [box[1] doubleValue],
                             [box[2] doubleValue], [box[3] doubleValue]);
    [rects addObject:[NSValue valueWithRect:rect]];
  }
  self.rects = rects;
}

- (NSView *)hitTest:(NSPoint)point {
  // Let WebKit handle the workspace context menu on the draggable header too.
  NSEvent *event = NSApp.currentEvent;
  if (event.type == NSEventTypeRightMouseDown || event.type == NSEventTypeRightMouseUp ||
      (event.type == NSEventTypeLeftMouseDown && (event.modifierFlags & NSEventModifierFlagControl))) return nil;
  NSPoint p = [self convertPoint:point fromView:self.superview];
  if (!NSPointInRect(p, self.bounds)) return nil;
  // Until layout arrives (including during resize), only take the native strip.
  NSArray<NSValue *> *rects = self.rects;
  if (!rects.count || NSWidth(rects.firstObject.rectValue) != NSWidth(self.bounds)) {
    NSRect content = [self convertRect:self.window.contentLayoutRect fromView:nil];
    return p.y < NSMinY(content) ? self : nil;
  }
  if (!NSPointInRect(p, rects.firstObject.rectValue)) return nil;
  for (NSUInteger i = 1; i < rects.count; i++) {
    if (NSPointInRect(p, rects[i].rectValue)) return nil;
  }
  return self;
}

- (void)mouseDown:(NSEvent *)event {
  if (event.clickCount == 2) [self.window zoom:nil];
  else [self.window performWindowDragWithEvent:event];
}
@end

@interface CFIDEAppDelegate : NSObject <NSApplicationDelegate, NSWindowDelegate, WKUIDelegate>
@property(nonatomic, strong) NSWindow *window;
@property(nonatomic, strong) WKWebView *webView;
@property(nonatomic, strong) NSTask *serverTask;
@property(nonatomic, assign) int serverPort;
@end

static NSString *ResourcePath(NSString *sub) {
  NSString *res = [[NSBundle mainBundle] resourcePath];
  return [res stringByAppendingPathComponent:sub];
}

// Read a line from the child's stdout without blocking the main thread forever.
static NSString *FirstLineWithPrefix(NSPipe *pipe, NSTimeInterval timeout) {
  NSMutableString *buf = [NSMutableString string];
  NSFileHandle *fh = [pipe fileHandleForReading];
  NSDate *deadline = [NSDate dateWithTimeIntervalSinceNow:timeout];
  NSMutableData *acc = [NSMutableData data];
  while ([deadline timeIntervalSinceNow] > 0) {
    NSData *chunk = [fh availableData];
    if (chunk.length == 0) {
      if (buf.length) break;
      [NSThread sleepForTimeInterval:0.02];
      continue;
    }
    [acc appendData:chunk];
    NSString *s = [[NSString alloc] initWithData:acc encoding:NSUTF8StringEncoding];
    if (!s) continue;
    buf.string = s;
    for (NSString *line in [buf componentsSeparatedByString:@"\n"]) {
      if ([line hasPrefix:@"CF IDE: "]) return line;
    }
  }
  return nil;
}

@implementation CFIDEAppDelegate

// WKWebView otherwise cancels confirmations, including Delete file.
- (void)webView:(WKWebView *)webView runJavaScriptConfirmPanelWithMessage:(NSString *)message
    initiatedByFrame:(WKFrameInfo *)frame completionHandler:(void (^)(BOOL))completionHandler {
  NSAlert *alert = [[NSAlert alloc] init];
  alert.messageText = message;
  [alert addButtonWithTitle:@"Cancel"];
  [alert addButtonWithTitle:@"OK"];
  [alert beginSheetModalForWindow:self.window completionHandler:^(NSModalResponse response) {
    completionHandler(response == NSAlertSecondButtonReturn);
  }];
}

- (BOOL)startServerWithError:(NSString **)err {
  NSString *node = @"/usr/bin/env";
  NSString *serverJs = ResourcePath(@"server/main.mjs");
  NSString *cfabric = ResourcePath(@"bin/cfabric");

  if (![[NSFileManager defaultManager] fileExistsAtPath:serverJs]) {
    *err = [NSString stringWithFormat:@"Missing server/main.mjs in bundle (%@)", serverJs];
    return NO;
  }
  if (![[NSFileManager defaultManager] fileExistsAtPath:cfabric]) {
    *err = [NSString stringWithFormat:@"Missing bin/cfabric in bundle (%@)", cfabric];
    return NO;
  }

  NSTask *task = [[NSTask alloc] init];
  task.executableURL = [NSURL fileURLWithPath:node];
  // --allow-native-run enables Native builds, running and CF Package (cfpkg)
  // in the IDE. Everything here is local, trusted, first-party code.
  task.arguments = @[ @"node", serverJs, @"--allow-native-run" ];
  NSMutableDictionary *env = [[[NSProcessInfo processInfo] environment] mutableCopy];
  env[@"CFABRIC"] = cfabric;
  env[@"CFPKG"] = ResourcePath(@"bin/cfpkg");
  env[@"PORT"] = @"0";              // let the server pick a free port
  env[@"NODE_OPTIONS"] = @"";
  task.currentDirectoryURL = [NSURL fileURLWithPath:[[NSBundle mainBundle] resourcePath]];

  NSPipe *out = [NSPipe pipe];
  task.standardOutput = out;
  task.standardError = [NSPipe pipe];

  // The server watches this pid and exits when we die -- otherwise killing the
  // app (even with SIGKILL) orphans node processes on their loopback ports.
  env[@"CFIDE_PARENT_PID"] = [NSString stringWithFormat:@"%d", getpid()];
  task.environment = env;

  NSError *launchErr = nil;
  if (![task launchAndReturnError:&launchErr]) {
    *err = [NSString stringWithFormat:@"Failed to launch node: %@", launchErr.localizedDescription];
    return NO;
  }
  self.serverTask = task;

  NSString *line = FirstLineWithPrefix(out, 15.0);
  if (!line) {
    *err = @"Server did not report a URL within 15s. Is node installed?";
    return NO;
  }

  // "CF IDE: http://127.0.0.1:PORT"
  NSRange r = [line rangeOfString:@"http://"];
  if (r.location == NSNotFound) {
    *err = [NSString stringWithFormat:@"Unexpected server output: %@", line];
    return NO;
  }
  NSString *url = [line substringFromIndex:r.location];
  NSURL *u = [NSURL URLWithString:url];
  if (!u) {
    *err = [NSString stringWithFormat:@"Bad server URL: %@", url];
    return NO;
  }
  self.serverPort = u.port.intValue;
  return YES;
}

- (void)confirmQuit:(id)sender {
  if (self.window.attachedSheet) return;
  NSAlert *alert = [[NSAlert alloc] init];
  alert.messageText = @"Quit cfide?";
  [alert addButtonWithTitle:@"Cancel"];
  [alert addButtonWithTitle:@"Quit"];
  [alert beginSheetModalForWindow:self.window completionHandler:^(NSModalResponse response) {
    if (response == NSAlertSecondButtonReturn) [NSApp terminate:nil];
  }];
}

- (void)closeFile:(id)sender {
  if (self.window.attachedSheet) return;
  [self.webView evaluateJavaScript:@"window.dispatchEvent(new Event('cfide-close-file'))"
                completionHandler:nil];
}

- (void)changeTextSize:(NSMenuItem *)sender {
  if (self.window.attachedSheet) return;
  NSString *script = [NSString stringWithFormat:
      @"window.dispatchEvent(new CustomEvent('cfide-font-size',{detail:%ld}))", (long)sender.tag];
  [self.webView evaluateJavaScript:script completionHandler:nil];
}

- (void)applicationDidFinishLaunching:(NSNotification *)note {
  NSMenu *bar = [[NSMenu alloc] init];
  NSMenu *appMenu = [[NSMenu alloc] initWithTitle:@"cfide"];
  [bar addItemWithTitle:@"cfide" action:nil keyEquivalent:@""].submenu = appMenu;
  [appMenu addItemWithTitle:@"Quit cfide…" action:@selector(confirmQuit:) keyEquivalent:@"q"].target = self;
  NSMenu *fileMenu = [[NSMenu alloc] initWithTitle:@"File"];
  [bar addItemWithTitle:@"File" action:nil keyEquivalent:@""].submenu = fileMenu;
  [fileMenu addItemWithTitle:@"Close File" action:@selector(closeFile:) keyEquivalent:@"w"].target = self;
  NSMenu *viewMenu = [[NSMenu alloc] initWithTitle:@"View"];
  [bar addItemWithTitle:@"View" action:nil keyEquivalent:@""].submenu = viewMenu;
  for (NSString *key in @[@"+", @"=", @"-", @"0"]) {
    NSInteger step = [key isEqual:@"0"] ? 0 : [key isEqual:@"-"] ? -1 : 1;
    NSString *title = step == 0 ? @"Actual Size" : step < 0 ? @"Make Text Smaller" : @"Make Text Bigger";
    NSMenuItem *item = [viewMenu addItemWithTitle:title action:@selector(changeTextSize:) keyEquivalent:key];
    item.target = self;
    item.tag = step;
    if ([key isEqual:@"="]) {
      item.hidden = YES;
      item.allowsKeyEquivalentWhenHidden = YES;
    }
  }
  NSApp.mainMenu = bar;

  NSRect frame = NSMakeRect(0, 0, 1180, 780);
  self.window = [[NSWindow alloc]
      initWithContentRect:frame
                styleMask:(NSWindowStyleMaskTitled | NSWindowStyleMaskClosable |
                           NSWindowStyleMaskMiniaturizable | NSWindowStyleMaskResizable)
                  backing:NSBackingStoreBuffered
                    defer:NO];
  self.window.title = @"cfide";
  self.window.titleVisibility = NSWindowTitleHidden;
  self.window.titlebarAppearsTransparent = YES;
  self.window.styleMask |= NSWindowStyleMaskFullSizeContentView;
  // Match the app's own background so there is no bezel flash while loading.
  self.window.backgroundColor =
      [NSColor colorWithSRGBRed:0x10 / 255.0 green:0x16 / 255.0 blue:0x19 / 255.0 alpha:1.0];
  self.window.delegate = self;
  [self.window center];

  WKWebViewConfiguration *cfg = [[WKWebViewConfiguration alloc] init];
  NSView *content = self.window.contentView;
  CFIDeTitlebar *titlebar = [[CFIDeTitlebar alloc] initWithFrame:content.bounds];
  titlebar.autoresizingMask = NSViewWidthSizable | NSViewHeightSizable;
  [cfg.userContentController addScriptMessageHandler:titlebar name:@"cfideHost"];
  self.webView = [[WKWebView alloc] initWithFrame:content.bounds configuration:cfg];
  self.webView.UIDelegate = self;
  self.webView.autoresizingMask = NSViewWidthSizable | NSViewHeightSizable;
  // No web-style text selection or drag-out before the page flags itself.
  self.webView.allowsMagnification = NO;
  self.webView.allowsLinkPreview = NO;
  self.webView.allowsBackForwardNavigationGestures = NO;
  self.webView.underPageBackgroundColor =
      [NSColor colorWithSRGBRed:0x10 / 255.0 green:0x16 / 255.0 blue:0x19 / 255.0 alpha:1.0];
  [content addSubview:self.webView];
  [content addSubview:titlebar];

  NSString *err = nil;
  if (![self startServerWithError:&err]) {
    [self showFatal:err];
    [self.window makeKeyAndOrderFront:nil];
    [NSApp activateIgnoringOtherApps:YES];
    return;
  }

  NSString *url = [NSString stringWithFormat:@"http://127.0.0.1:%d/", self.serverPort];
  [self.webView loadRequest:[NSURLRequest requestWithURL:[NSURL URLWithString:url]]];

  [self.window makeKeyAndOrderFront:nil];
  [NSApp activateIgnoringOtherApps:YES];
}

- (void)showFatal:(NSString *)message {
  NSTextField *label = [[NSTextField alloc] initWithFrame:NSMakeRect(30, 30, 1120, 700)];
  label.stringValue = [NSString stringWithFormat:@"cfide could not start.\n\n%@", message];
  label.editable = NO;
  label.bezeled = NO;
  label.drawsBackground = NO;
  label.selectable = YES;
  self.window.contentView = label;
}

- (BOOL)applicationSupportsSecureRestorableState:(NSApplication *)app { return YES; }

- (void)windowWillClose:(NSNotification *)note {
  [self.serverTask terminate];
  [NSApp terminate:nil];
}

- (void)applicationWillTerminate:(NSNotification *)note {
  [self.serverTask terminate];
}

@end

int main(void) {
  @autoreleasepool {
    NSApplication *app = [NSApplication sharedApplication];
    CFIDEAppDelegate *delegate = [[CFIDEAppDelegate alloc] init];
    app.delegate = delegate;
    [app setActivationPolicy:NSApplicationActivationPolicyRegular];
    [app run];
  }
  return 0;
}
