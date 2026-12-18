import { Argument, type GuestArguments } from "../../objc/host";
import { ExceptionName, GuestRaise } from "../exceptions";
import { PropertyListFormat } from "../property-list-serialization";
import { ARCHIVER, type ArchiverHost, type EncoderStates } from "./archiver-state";

export const DEFAULT_OUTPUT_FORMAT = PropertyListFormat.Binary;

/** The class-name mappings, delegate, output format and secure-coding flag of NSKeyedArchiver. */
export function installArchiverOptions(
  host: ArchiverHost,
  known: EncoderStates,
  state: EncoderStates,
  globalNames: Map<string, string>,
) {
  const setName = (names: Map<string, string>, args: GuestArguments) => {
    const cls = host.className(args(Argument.Second)),
      coded = args(Argument.First);
    if (coded) names.set(cls, host.text(coded));
    else names.delete(cls);
  };
  const nameFor = (names: Map<string, string>, args: GuestArguments) => {
    const name = names.get(host.className(args(Argument.First)));
    return name === undefined ? 0 : host.string(name);
  };
  host.method(ARCHIVER, true, "setClassName:forClass:", (_, args) => setName(globalNames, args));
  host.method(ARCHIVER, true, "classNameForClass:", (_, args) => nameFor(globalNames, args));
  host.method(ARCHIVER, false, "setClassName:forClass:", (self, args) =>
    setName(state(self).names, args),
  );
  host.method(ARCHIVER, false, "classNameForClass:", (self, args) =>
    nameFor(known(self).names, args),
  );
  host.method(ARCHIVER, false, "delegate", (self) => known(self).delegate);
  host.method(ARCHIVER, false, "setDelegate:", (self, args) => {
    state(self).delegate = args(Argument.First);
  });
  host.method(ARCHIVER, false, "outputFormat", (self) => known(self).format);
  host.method(ARCHIVER, false, "setOutputFormat:", (self, args) => {
    const format = args(Argument.First);
    if (format !== PropertyListFormat.XML && format !== PropertyListFormat.Binary)
      throw new GuestRaise(
        ExceptionName.InvalidArgument,
        `*** -[NSKeyedArchiver setOutputFormat:]: format ${format} is not supported`,
      );
    state(self).format = format;
  });
  host.method(ARCHIVER, false, "requiresSecureCoding", (self) => Number(known(self).secure));
  host.method(ARCHIVER, false, "setRequiresSecureCoding:", (self, args) => {
    state(self).secure = args(Argument.First) !== 0;
  });
}
