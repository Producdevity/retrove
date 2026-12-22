"""Relocate one armv7 Mach-O object into an image that loads at any page-aligned address.

LLD cannot link 32-bit ARM Mach-O. The library is one LLVM module by the time it is compiled, so
the linker's remaining work is laying out sections, resolving references and listing what is left.
"""
import struct

PAGE = 4096
WORD = 4
ZEROFILL = 1
NON_LAZY_POINTERS = 6
INITIALIZERS = 9
SECTION_KIND = 0xff
INDIRECT_LOCAL = 0x80000000
INDIRECT_ABSOLUTE = 0x40000000
N_EXT, N_TYPE, N_SECT, N_STAB = 1, 0x0e, 0x0e, 0xe0
VANILLA, PAIR, SECTDIFF, LOCAL_SECTDIFF, BRANCH, HALF, HALF_SECTDIFF = 0, 1, 2, 3, 5, 8, 9
STUB = 0xe51ff004  # ldr pc, [pc, #-4]
ARM_PC_BIAS = 8


class Section:
    def __init__(self, raw):
        names = raw[:32].split(b"\0")
        self.name = raw[:16].rstrip(b"\0").decode()
        self.segment = raw[16:32].rstrip(b"\0").decode()
        fields = struct.unpack("<9I", raw[32:68])
        (self.address, self.size, self.offset, align, self.relocations, self.relocation_count,
         flags, self.indirect, _) = fields
        self.align = 1 << align
        self.kind = flags & SECTION_KIND
        self.place = 0
        assert names


class Object:
    def __init__(self, blob):
        magic, cpu, _, kind, commands, _, _ = struct.unpack_from("<7I", blob)
        assert (magic, cpu, kind) == (0xfeedface, 12, 1), "not an ARM Mach-O object"
        self.blob = blob
        self.sections = []
        at = 28
        for _ in range(commands):
            command, size = struct.unpack_from("<2I", blob, at)
            if command == 1:
                count = struct.unpack_from("<I", blob, at + 48)[0]
                for index in range(count):
                    start = at + 56 + 68 * index
                    self.sections.append(Section(blob[start:start + 68]))
            elif command == 2:
                symoff, nsyms, stroff, strsize = struct.unpack_from("<4I", blob, at + 8)
                strings = blob[stroff:stroff + strsize]
                self.symbols, self.descriptions = [], []
                for index in range(nsyms):
                    name, flags, section, description, value = struct.unpack_from(
                        "<IBBHI", blob, symoff + 12 * index)
                    text = strings[name:strings.index(b"\0", name)].decode()
                    self.symbols.append((text, flags, section, value))
                    self.descriptions.append(description)
            elif command == 11:
                offset, count = struct.unpack_from("<2I", blob, at + 56)
                self.indirect = struct.unpack_from(f"<{count}I", blob, offset)
            at += size


class Image:
    """The laid-out library: bytes, and what a loader must still fill in."""

    def __init__(self, obj):
        self.object = obj
        self.rebases = []
        self.imports = {}
        self.stubs = {}
        self.initializers = []
        self._place()
        self._relocate()
        self.exports = {
            name: self._address(section, value)
            for name, flags, section, value in obj.symbols
            if flags & N_EXT and flags & N_TYPE == N_SECT and not flags & N_STAB
        }

    def _place(self):
        def layout(sections, at):
            for section in sections:
                at = -(-at // section.align) * section.align
                section.place = at
                at += section.size
            return at

        used = [s for s in self.object.sections if s.segment != "__DWARF"]
        code = [s for s in used if s.segment == "__TEXT" and s.name != "__eh_frame"]
        data = [s for s in used if s.segment == "__DATA" and s.kind != ZEROFILL]
        zero = [s for s in used if s.kind == ZEROFILL]
        code.sort(key=lambda s: s.name not in ("__text", "__StaticInit"))
        self.stub_base = -(-layout(code, 0) // WORD) * WORD
        undefined = [n for n, flags, section, _ in self.object.symbols
                     if not flags & N_STAB and not section and flags & N_EXT]
        self.stub_limit = self.stub_base + 2 * WORD * len(undefined)
        self.data_start = -(-self.stub_limit // PAGE) * PAGE
        self.file_size = layout(data, self.data_start)
        self.size = -(-layout(zero, self.file_size) // PAGE) * PAGE
        self.bytes = bytearray(self.file_size)
        self.placed = {id(s) for s in code + data + zero}
        for section in code + data:
            self.bytes[section.place:section.place + section.size] = \
                self.object.blob[section.offset:section.offset + section.size]

    def _address(self, ordinal, value):
        section = self.object.sections[ordinal - 1]
        return section.place + value - section.address

    def _delta(self, address):
        """How far the section that holds an object address moved."""
        for section in self.object.sections:
            if section.address <= address < section.address + section.size:
                return section.place - section.address
        ends = [s for s in self.object.sections if address == s.address + s.size]
        assert ends, f"no section holds {address:#x}"
        return ends[0].place - ends[0].address

    def _word(self, at):
        return struct.unpack_from("<I", self.bytes, at)[0]

    def _put(self, at, value):
        struct.pack_into("<I", self.bytes, at, value & 0xffffffff)

    def _import(self, name, at, addend=0):
        self._put(at, addend)
        self.imports.setdefault(name, []).append(at)

    def _stub(self, name):
        if name not in self.stubs:
            at = self.stub_base + 2 * WORD * len(self.stubs)
            assert at < self.stub_limit
            self.stubs[name] = at
            self._put(at, STUB)
            self._import(name, at + WORD)
        return self.stubs[name]

    def _relocate(self):
        for section in self.object.sections:
            if id(section) not in self.placed:
                continue
            entries = struct.iter_unpack(
                "<2I", self.object.blob[section.relocations:
                                        section.relocations + 8 * section.relocation_count])
            for first, second in entries:
                pair = None
                scattered = first >> 31
                kind = first >> 24 & 15 if scattered else second >> 28
                if kind in (SECTDIFF, LOCAL_SECTDIFF, HALF, HALF_SECTDIFF):
                    pair = next(entries)
                offset = first & 0xffffff if scattered else first
                self._apply(section, offset, kind, scattered, first, second, pair)
            if section.kind == NON_LAZY_POINTERS:
                self._pointers(section)
            if section.kind == INITIALIZERS:
                self.initializers += [self._word(section.place + at)
                                      for at in range(0, section.size, WORD)]

    def _pointers(self, section):
        for index in range(section.size // WORD):
            symbol = self.object.indirect[section.indirect + index]
            at = section.place + WORD * index
            if symbol & (INDIRECT_LOCAL | INDIRECT_ABSOLUTE):
                continue
            name, flags, ordinal, value = self.object.symbols[symbol]
            if flags & N_TYPE == N_SECT:
                self._put(at, self._address(ordinal, value))
                self.rebases.append(at)
            else:
                self._import(name, at)

    def _apply(self, section, offset, kind, scattered, first, second, pair):
        at = section.place + offset
        if kind in (SECTDIFF, LOCAL_SECTDIFF):
            self._put(at, self._word(at) + self._delta(second) - self._delta(pair[1]))
            return
        if kind in (HALF, HALF_SECTDIFF):
            self._half(at, kind, scattered, first, second, pair)
            return
        external = not scattered and second >> 27 & 1
        symbol = self.object.symbols[second & 0xffffff] if external else None
        if kind == VANILLA:
            assert (first >> 28 & 3 if scattered else second >> 25 & 3) == 2
            self._pointer(at, scattered, second, symbol)
        elif kind == BRANCH:
            self._branch(section, offset, second, symbol)
        else:
            raise AssertionError(f"relocation kind {kind}")

    def _pointer(self, at, scattered, second, symbol):
        content = self._word(at)
        if symbol:
            name, flags, ordinal, value = symbol
            if flags & N_TYPE != N_SECT:
                self._import(name, at, content)
                return
            self._put(at, content + self._address(ordinal, value))
        elif scattered:
            self._put(at, content + self._delta(second))
        else:
            moved = self.object.sections[(second & 0xffffff) - 1]
            self._put(at, content + moved.place - moved.address)
        self.rebases.append(at)

    def _branch(self, section, offset, second, symbol):
        at = section.place + offset
        word = self._word(at)
        displacement = (word & 0xffffff) - ((word & 0x800000) << 1) << 2
        target = section.address + offset + ARM_PC_BIAS + displacement
        assert word >> 28 != 15, "BLX to Thumb code"
        if symbol:
            name, flags, ordinal, value = symbol
            defined = flags & N_TYPE == N_SECT
            target += self._address(ordinal, value) if defined else self._stub(name)
        else:
            moved = self.object.sections[(second & 0xffffff) - 1]
            target += moved.place - moved.address
        distance = target - (at + ARM_PC_BIAS)
        assert distance % WORD == 0 and -1 << 25 <= distance < 1 << 25
        self._put(at, word & 0xff000000 | distance >> 2 & 0xffffff)

    def _half(self, at, kind, scattered, first, second, pair):
        """movw or movt; the pair's address field carries the other half of the value."""
        length = first >> 28 & 3 if scattered else second >> 25 & 3
        assert not length & 2, "Thumb movw"
        word = self._word(at)
        immediate = word >> 4 & 0xf000 | word & 0xfff
        other = pair[0] & 0xffff
        high = length & 1
        value = (immediate << 16 | other) if high else (other << 16 | immediate)
        assert kind == HALF_SECTDIFF, "absolute address in code"
        value += self._delta(second) - self._delta(pair[1])
        half = (value >> 16 if high else value) & 0xffff
        self._put(at, word & ~0xf0fff | (half & 0xf000) << 4 | half & 0xfff)
