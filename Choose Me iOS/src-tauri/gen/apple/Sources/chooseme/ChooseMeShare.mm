// Native share sheet. No automatic sharing: a human chooses an activity or cancels.
#import <UIKit/UIKit.h>
#include <stdint.h>

typedef void (*ChooseMeShareCompletion)(uint64_t, int32_t);
extern "C" void chooseme_share_public_url(
    const char *url_utf8, const char *text_utf8, uint64_t request_id,
    ChooseMeShareCompletion completion) {
    @autoreleasepool {
        NSString *rawURL = [NSString stringWithUTF8String:url_utf8 ?: ""];
        NSString *shareText = [NSString stringWithUTF8String:text_utf8 ?: ""];
        NSURL *url = rawURL ? [NSURL URLWithString:rawURL] : nil;
        if (!url || !completion) {
            if (completion) completion(request_id, -1);
            return;
        }
        dispatch_async(dispatch_get_main_queue(), ^{
            static BOOL sharing = NO;
            if (sharing) { completion(request_id, -2); return; }
            UIWindow *keyWindow = nil;
            for (UIScene *scene in UIApplication.sharedApplication.connectedScenes) {
                if (![scene isKindOfClass:UIWindowScene.class] ||
                    scene.activationState != UISceneActivationStateForegroundActive) continue;
                for (UIWindow *window in ((UIWindowScene *)scene).windows) {
                    if (window.isKeyWindow) { keyWindow = window; break; }
                }
                if (keyWindow) break;
            }
            UIViewController *presenter = keyWindow.rootViewController;
            while (presenter.presentedViewController &&
                   !presenter.presentedViewController.isBeingDismissed) {
                presenter = presenter.presentedViewController;
            }
            if (!presenter || [presenter isKindOfClass:UIActivityViewController.class] ||
                !presenter.view.window || presenter.isBeingDismissed) {
                completion(request_id, -1); return;
            }
            NSArray *items = shareText.length ? @[shareText, url] : @[url];
            UIActivityViewController *controller = [[UIActivityViewController alloc]
                    initWithActivityItems:items applicationActivities:nil];
            UIPopoverPresentationController *popover = controller.popoverPresentationController;
            if (popover) {
                popover.sourceView = presenter.view;
                CGRect bounds = presenter.view.bounds;
                popover.sourceRect = CGRectMake(CGRectGetMidX(bounds), CGRectGetMidY(bounds), 1, 1);
                popover.permittedArrowDirections = 0;
            }
            sharing = YES;
            controller.completionWithItemsHandler =
                ^(UIActivityType type, BOOL completed, NSArray *items, NSError *error) {
                    sharing = NO;
                    completion(request_id, error ? -1 : (completed ? 1 : 0));
                };
            [presenter presentViewController:controller animated:YES completion:nil];
#if !__has_feature(objc_arc)
            [controller release];
#endif
        });
    }
}

// Explicit legal/support action; the validated URL opens the system handler.
extern "C" void chooseme_open_legal_url(const char *url_utf8, uint64_t request_id,
    ChooseMeShareCompletion completion) {
    @autoreleasepool {
        NSString *rawURL = [NSString stringWithUTF8String:url_utf8 ?: ""];
        NSURL *url = rawURL ? [NSURL URLWithString:rawURL] : nil;
        if (!url || !completion) {
            if (completion) completion(request_id, -1);
            return;
        }
        dispatch_async(dispatch_get_main_queue(), ^{
            [UIApplication.sharedApplication openURL:url options:@{}
                completionHandler:^(BOOL success) {
                    completion(request_id, success ? 1 : 0);
                }];
        });
    }
}
