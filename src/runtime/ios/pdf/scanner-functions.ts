import { operations } from "../../graphics/pdf/draw/content";
import { QuartzTable } from "../../graphics/core-graphics/quartz-table";
import type { PdfObject } from "../../graphics/pdf/file/objects";
import type { GuestArguments } from "../objc/host";
import type { GuestFunctions } from "../objc/runtime-functions";
import type { ContentStream } from "./content-functions";
import { Owner } from "./handles";
import type { PdfRuntime } from "./runtime";
import { storeValue, TYPED_READS } from "./values";

type OperatorTable = Map<string, number>;
interface Scanner {
  readonly content: number;
  readonly table: number;
  readonly info: number;
  readonly owner: Owner;
  stack: PdfObject[];
  running: boolean;
  stopped: boolean;
}
const OperatorArgument = { Table: 0, Name: 1, Callback: 2 } as const;
const ScannerArgument = { Content: 0, Table: 1, Info: 2 } as const;

class Scanners {
  readonly operators: QuartzTable<OperatorTable>;
  readonly table: QuartzTable<Scanner>;
  constructor(
    private readonly runtime: PdfRuntime,
    readonly contents: QuartzTable<ContentStream>,
  ) {
    this.operators = new QuartzTable(runtime.tables);
    this.table = new QuartzTable(runtime.tables, async (scanner) => {
      scanner.owner.close();
      await contents.release(scanner.content);
      await this.operators.release(scanner.table);
    });
  }
  async scan(pointer: number): Promise<number> {
    const { table: scanners, contents, operators, runtime } = this;
    const scanner = scanners.get(pointer),
      content = scanner && contents.get(scanner.content),
      callbacks = scanner && operators.get(scanner.table);
    if (!scanner || !content || !callbacks || scanner.running) return 0;
    scanners.retain(pointer);
    scanner.running = true;
    scanner.stopped = false;
    try {
      for (const { operator, operands } of operations(content.bytes())) {
        const callback = callbacks.get(operator);
        if (!callback) continue;
        scanner.stack = [...operands];
        await runtime.callGuest(callback, [pointer, scanner.info]);
        if (scanner.stopped) return 0;
      }
      return 1;
    } finally {
      scanner.stack = [];
      scanner.running = false;
      await scanners.release(pointer);
    }
  }
  /** Takes the last operand when `store` accepts it. */
  pop(pointer: number, store: (object: PdfObject, owner: Owner) => boolean): number {
    const scanner = this.table.get(pointer),
      top = scanner?.stack.at(-1);
    if (!scanner || !top || !store(top, scanner.owner)) return 0;
    scanner.stack.pop();
    return 1;
  }
}

/** CGPDFOperatorTable and CGPDFScanner. */
export function scannerFunctions(
  runtime: PdfRuntime,
  contents: QuartzTable<ContentStream>,
): GuestFunctions {
  const { handles, memory, text } = runtime,
    reading = new Scanners(runtime, contents),
    { operators, table: scanners } = reading;
  return {
    _CGPDFOperatorTableCreate: () => operators.add(new Map()),
    _CGPDFOperatorTableRetain: (args) => operators.retain(args(0)),
    _CGPDFOperatorTableRelease: (args) => operators.release(args(0)),
    _CGPDFOperatorTableSetCallback: (args) => {
      if (args(OperatorArgument.Name))
        operators
          .get(args(OperatorArgument.Table))
          ?.set(text(args(OperatorArgument.Name)), args(OperatorArgument.Callback));
    },
    _CGPDFScannerCreate: (args) => {
      const content = contents.get(args(ScannerArgument.Content));
      if (!content || !operators.retain(args(ScannerArgument.Table))) return 0;
      contents.retain(args(ScannerArgument.Content));
      return scanners.add({
        content: args(ScannerArgument.Content),
        table: args(ScannerArgument.Table),
        info: args(ScannerArgument.Info),
        owner: new Owner(handles, content.owner.document),
        stack: [],
        running: false,
        stopped: false,
      });
    },
    _CGPDFScannerRetain: (args) => scanners.retain(args(0)),
    _CGPDFScannerRelease: (args) => scanners.release(args(0)),
    _CGPDFScannerScan: (args) => reading.scan(args(0)),
    _CGPDFScannerStop: (args) => {
      const scanner = scanners.get(args(0));
      if (scanner) scanner.stopped = true;
    },
    _CGPDFScannerGetContentStream: (args) => scanners.get(args(0))?.content ?? 0,
    _CGPDFScannerPopObject: (args) =>
      reading.pop(args(0), (object, owner) => {
        if (args(1)) memory.word(args(1), owner.pointer(object));
        return true;
      }),
    ...Object.fromEntries(
      TYPED_READS.map(([name, type]) => [
        `_CGPDFScannerPop${name}`,
        (args: GuestArguments) =>
          reading.pop(args(0), (object, owner) => storeValue(memory, owner, object, type, args(1))),
      ]),
    ),
  };
}
