import { describe, expect, it } from "vite-plus/test";
import {
  conformsTo,
  declarationOf,
  exportsType,
  descriptionOf,
  identifierForTag,
  identifiersForTag,
  preferredTag,
  typesEqual,
} from "./uniform-types";
import { TagClass, UniformTypeSymbols } from "./uniform-type-symbols";

describe("uniform types", () => {
  it("maps extensions and MIME types to identifiers and back", () => {
    expect(identifierForTag(TagClass.FilenameExtension, "JPG")).toBe("public.jpeg");
    expect(identifierForTag(TagClass.MIMEType, "image/png")).toBe("public.png");
    expect(preferredTag("public.jpeg", TagClass.FilenameExtension)).toBe("jpeg");
    expect(preferredTag("public.png", TagClass.MIMEType)).toBe("image/png");
    expect(preferredTag("public.mp3", TagClass.MIMEType)).toBe("audio/mpeg");
  });
  it("gives unknown tags a dynamic identifier with no preferred tag", () => {
    expect(identifierForTag(TagClass.FilenameExtension, "xyz")).toBe("dyn.ext.xyz");
    expect(preferredTag("dyn.ext.xyz", TagClass.MIMEType)).toBeUndefined();
    expect(descriptionOf("dyn.ext.xyz")).toBeUndefined();
    expect(declarationOf("dyn.ext.xyz")).toBeUndefined();
  });
  it("lists every type declaring a tag, narrowed by conformance", () => {
    expect(identifiersForTag(TagClass.FilenameExtension, "mp4")).toEqual([
      "public.mpeg-4",
      "public.mpeg-4-audio",
    ]);
    expect(identifierForTag(TagClass.FilenameExtension, "mp4", "public.audio")).toBe(
      "public.mpeg-4-audio",
    );
    expect(identifierForTag(TagClass.FilenameExtension, "png", "public.audio")).toBe("dyn.ext.png");
    expect(identifierForTag(TagClass.FilenameExtension, "m4a")).toBe("com.apple.m4a-audio");
  });
  it("follows conformance up the hierarchy", () => {
    expect(conformsTo("public.png", "public.image")).toBe(true);
    expect(conformsTo("public.png", "public.item")).toBe(true);
    expect(conformsTo("com.apple.m4a-audio", "public.audiovisual-content")).toBe(true);
    expect(conformsTo("public.item", "public.png")).toBe(false);
    expect(conformsTo("bogus.type", "bogus.type")).toBe(true);
    expect(conformsTo("dyn.ext.xyz", "public.data")).toBe(false);
    expect(typesEqual("PUBLIC.PNG", "public.png")).toBe(true);
  });
  it("declares descriptions and tag specifications", () => {
    expect(descriptionOf("public.png")).toBe("PNG image");
    expect(declarationOf("public.png")).toEqual({
      UTTypeIdentifier: "public.png",
      UTTypeDescription: "PNG image",
      UTTypeConformsTo: ["public.image"],
      UTTypeTagSpecification: {
        "public.filename-extension": ["png"],
        "public.mime-type": ["image/png"],
      },
    });
  });
  it("exports the constants apps use", () => {
    expect(UniformTypeSymbols._kUTTypeJPEG).toBe("public.jpeg");
    expect(UniformTypeSymbols._kUTTypeTagSpecificationKey).toBe("UTTypeTagSpecification");
    expect(UniformTypeSymbols._kUTExportedTypeDeclarationsKey).toBe("UTExportedTypeDeclarations");
    expect(UniformTypeSymbols._kUTTypeUTF8PlainText).toBe("public.utf8-plain-text");
  });
});

describe("exported types", () => {
  it("are those the Info.plist declares, compared without regard to case", () => {
    const info = {
      UTExportedTypeDeclarations: [{ UTTypeIdentifier: "com.test.save" }, "other", 3],
    };
    expect(exportsType(info, "COM.test.Save")).toBe(true);
    expect(exportsType(info, "public.jpeg")).toBe(false);
    expect(exportsType({}, "com.test.save")).toBe(false);
  });
});
