import type { UIKitHost } from "../host";

export const NavigationClass = {
  Controller: "UIViewController",
  Navigation: "UINavigationController",
  Bar: "UINavigationBar",
  Item: "UINavigationItem",
  BarItem: "UIBarButtonItem",
  View: "UIView",
} as const;
/** UINavigationBar's fixed portrait height. */
export const BAR_HEIGHT = 44;

export interface NavigationHost extends UIKitHost {
  classNamed(name: string): number;
  selector(name: string): number;
  /** An autoreleased NSArray holding `values`. */
  array(values: readonly number[]): number;
  elements(array: number): readonly number[];
  keyWindow(): number;
  /** Calls a guest block with its arguments after the block pointer. */
  callBlock(block: number, args: number[]): Promise<unknown>;
  readonly bars: {
    adopt(className: string, release?: (self: number) => Promise<void>): void;
    setItems(self: number, array: number): Promise<void>;
  };
}

/** A presentation or dismissal that an app may animate itself. */
export interface ModalChange {
  readonly presenting: boolean;
  readonly controller: number;
  readonly presenter: number;
  /** The view of the controller that comes or goes. */
  readonly view: number;
  /** Runs once the change is over; `completed` is false for one the player called off. */
  readonly finish: (completed: boolean) => Promise<void>;
  /** The app's block for the end of the change, or 0. */
  readonly completion: number;
}
/** Transitions of controllers with a transitioning delegate, for apps that use them. */
export interface ModalTransitions {
  /** Whether the app animates `change` and so calls its `finish`. */
  readonly start: (change: ModalChange) => Promise<boolean>;
  /** Lets go of what a dismissed controller's presentation left in the window. */
  readonly ended: (controller: number) => Promise<void>;
}

/** Which controller presented or contains which, for parentViewController and dismissal. */
export class ControllerTree {
  /** Presented controller to its presenter. */
  readonly presenters = new Map<number, number>();
  /** Presenter to the controller it presents modally. */
  readonly presented = new Map<number, number>();
  /** Child controller to its navigation controller. */
  readonly containers = new Map<number, number>();
  /** Child controller to the container controller it was added to. */
  readonly parents = new Map<number, number>();
  readonly children = new Map<number, number[]>();
  /** The controllers whose appearance or removal is in progress, for isBeingPresented and kin. */
  readonly beingPresented = new Set<number>();
  readonly beingDismissed = new Set<number>();
  readonly movingToParent = new Set<number>();
  readonly movingFromParent = new Set<number>();
  transitions: ModalTransitions | undefined;
  parent(controller: number): number {
    return (
      this.containers.get(controller) ??
      this.parents.get(controller) ??
      this.presenters.get(controller) ??
      0
    );
  }
  /** The navigation controller holding `controller`, or `controller` when it is one. */
  navigation(controller: number, isNavigation: (pointer: number) => boolean): number {
    const seen = new Set<number>();
    for (let current = controller; current && !seen.has(current); current = this.parent(current)) {
      seen.add(current);
      if (isNavigation(current)) return current;
    }
    return 0;
  }
}
