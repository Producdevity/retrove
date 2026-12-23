#include "show.h"
#include <bzlib.h>

#define SIZE 200000

static char plain[SIZE], packed[SIZE], restored[SIZE];

/* minizip and other archive readers feed the stream in pieces. */
static void inPieces(unsigned length) {
  bz_stream stream;
  int code = BZ_OK, calls = 0;
  memset(&stream, 0, sizeof stream);
  memset(restored, 0, SIZE);
  NUMBER(BZ2_bzDecompressInit(&stream, 0, 0));
  stream.next_in = packed;
  stream.next_out = restored;
  while (code == BZ_OK) {
    unsigned left = length - (unsigned)(stream.next_in - packed);
    stream.avail_in = left < 1000 ? left : 1000;
    stream.avail_out = 7000;
    code = BZ2_bzDecompress(&stream);
    ++calls;
  }
  NUMBER(code);
  NUMBER(calls);
  NUMBER(stream.total_in_lo32 == length);
  NUMBER(stream.total_out_lo32);
  NUMBER(BZ2_bzDecompressEnd(&stream));
  NUMBER(memcmp(plain, restored, SIZE));
}

int main(void) {
  unsigned index, seed = 1, length = SIZE, size = SIZE;
  int code;
  char line[32];
  BZFILE *file;
  for (index = 0; index < SIZE; ++index) {
    seed = seed * 1103515245u + 12345u;
    plain[index] = "etaoin shrdlu"[(seed >> 16) % 13];
  }
  enterWritableFolder();
  TEXT(BZ2_bzlibVersion());
  NUMBER(BZ2_bzBuffToBuffCompress(packed, &length, plain, SIZE, 9, 0, 0));
  NUMBER(length);
  inPieces(length);
  NUMBER(BZ2_bzBuffToBuffDecompress(restored, &size, packed, length, 0, 0));
  NUMBER(size);
  size = 100;
  NUMBER(BZ2_bzBuffToBuffDecompress(restored, &size, packed, length, 1, 0));
  packed[length / 2] ^= 1;
  size = SIZE;
  NUMBER(BZ2_bzBuffToBuffDecompress(restored, &size, packed, length, 0, 0));
  NUMBER(BZ2_bzBuffToBuffDecompress(restored, &size, plain, SIZE, 0, 0));
  file = BZ2_bzopen("test.bz2", "w");
  NUMBER(BZ2_bzwrite(file, "hello bzip2", 11));
  BZ2_bzclose(file);
  file = BZ2_bzopen("test.bz2", "r");
  memset(line, 0, sizeof line);
  NUMBER(BZ2_bzread(file, line, sizeof line));
  TEXT(line);
  TEXT(BZ2_bzerror(file, &code));
  BZ2_bzclose(file);
  remove("test.bz2");
  return 0;
}
