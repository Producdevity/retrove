import { hostKeyType } from "../foundation/key-value-types";

/** The receiver and the selector, which every method takes first. */
const IMPLICIT = "@:";
const OBJECT = "@";
const WORD = "i";
const SETTER = /^set[A-Z]/u;
/** Selectors that return nothing. */
const COMMAND =
  /^(?:set|add|insert|remove|replace|exchange|sort|perform|show|hide|start|stop|begin|end|cancel|reload|scroll|select|deselect|move|push|bring|send|register|post|invalidate|layout|draw|enumerate|encode|get|make|minimize|fire|finish|append|delete)(?=[A-Z:]|$)/u;
/** What a selector part ends in says what its argument is. */
const ARGUMENTS: readonly (readonly [RegExp, string])[] = [
  [/(?:Rect|Frame|Bounds)$/iu, "{CGRect={CGPoint=ff}{CGSize=ff}}"],
  [/(?:Point|Center|Offset|atPoint)$/iu, "{CGPoint=ff}"],
  [/Size$/iu, "{CGSize=ff}"],
  [/Insets$/iu, "{UIEdgeInsets=ffff}"],
  [/Range$/iu, "{_NSRange=II}"],
  [/(?:Interval|Duration|Delay)$/iu, "d"],
  [/(?:Float|Alpha|Scale|Width|Height|Radius)$/iu, "f"],
  [/Double$/iu, "d"],
  [
    /(?:Object|Objects|From(?:Array|Set|Dictionary)|Array|Set|Dictionary|Key|KeyPath|Path|URL|String|Text|Title|Titles|Message|Name|Image|Color|Font|Attributes|View|Subview|Controller|Item|Items|Target|Delegate|Data|Date|Window|Layer|Sublayer|Animation|Recognizer|Observer|Predicate|Descriptors|Notification|Event|Request|Info|IndexPath|IndexPaths|Value|Values|Block|Handler|Completion)$/iu,
    OBJECT,
  ],
];
const encoded = (type: ReturnType<typeof hostKeyType>): string | undefined =>
  typeof type === "object" ? type.encoding : type;
const property = (name: string): string | undefined =>
  encoded(hostKeyType(name.charAt(0).toLowerCase() + name.slice(1), false));

function argumentType(part: string, index: number): string {
  const setter = index === 0 && SETTER.test(part);
  const known = setter ? property(part.slice("set".length)) : undefined;
  return known ?? ARGUMENTS.find(([ending]) => ending.test(part))?.[1] ?? WORD;
}

/**
 * The type encoding of one of Retrove's own methods, which carries none. It follows from the
 * selector: the property a setter sets, and what the other parts are named after.
 */
export function hostMethodEncoding(selector: string): string {
  const parts = selector.split(":").slice(0, -1);
  const result = COMMAND.test(selector) ? "v" : (property(selector) ?? OBJECT);
  return `${result}${IMPLICIT}${parts.map(argumentType).join("")}`;
}
