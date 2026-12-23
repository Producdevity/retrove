export type MultiplyInstruction =
  | {
      readonly kind: "mul";
      readonly accumulate: "none" | "add" | "sub";
      readonly s: boolean;
      readonly rd: number;
      readonly rn: number;
      readonly rm: number;
      readonly ra: number;
    }
  | {
      readonly kind: "div";
      readonly signed: boolean;
      readonly rd: number;
      readonly rn: number;
      readonly rm: number;
    }
  | {
      readonly kind: "mulhigh";
      readonly rd: number;
      readonly rn: number;
      readonly rm: number;
      readonly ra?: number;
      readonly subtract: boolean;
      readonly round: boolean;
    }
  | {
      readonly kind: "mull";
      readonly signed: boolean;
      readonly accumulate: boolean;
      readonly s: boolean;
      readonly lo: number;
      readonly hi: number;
      readonly rn: number;
      readonly rm: number;
    }
  | {
      /** SMULxy, or SMLAxy when `ra` is present (sets Q when the accumulate overflows). */
      readonly kind: "mulhalf";
      readonly rd: number;
      readonly rn: number;
      readonly rm: number;
      readonly ra?: number;
      readonly nTop: boolean;
      readonly mTop: boolean;
    }
  | {
      /** SMULWy, or SMLAWy when `ra` is present: the top 32 bits of rn * a halfword of rm (48-bit product). */
      readonly kind: "mulword";
      readonly rd: number;
      readonly rn: number;
      readonly rm: number;
      readonly ra?: number;
      readonly mTop: boolean;
    }
  | {
      /** SMLALxy: halfword product added to the 64-bit value in hi:lo. */
      readonly kind: "mulhalflong";
      readonly lo: number;
      readonly hi: number;
      readonly rn: number;
      readonly rm: number;
      readonly nTop: boolean;
      readonly mTop: boolean;
    }
  | {
      /**
       * SMUAD, SMUSD, SMLAD and SMLSD (`ra` present): both halfword products of rn and rm, or of rn and
       * rm with its halves swapped when `exchange`, summed or subtracted. SMUAD, SMLAD and SMLSD set Q on overflow.
       */
      readonly kind: "muldual";
      readonly rd: number;
      readonly rn: number;
      readonly rm: number;
      readonly ra?: number;
      readonly exchange: boolean;
      readonly subtract: boolean;
    }
  | {
      /** SMLALD and SMLSLD: the dual halfword products added to the 64-bit value in hi:lo. */
      readonly kind: "mulduallong";
      readonly lo: number;
      readonly hi: number;
      readonly rn: number;
      readonly rm: number;
      readonly exchange: boolean;
      readonly subtract: boolean;
    }
  | {
      /** UMAAL: unsigned rn * rm + lo + hi into hi:lo. */
      readonly kind: "umaal";
      readonly lo: number;
      readonly hi: number;
      readonly rn: number;
      readonly rm: number;
    };
