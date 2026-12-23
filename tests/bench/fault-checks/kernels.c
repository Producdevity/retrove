/* Loops over memory that show what fault checks cost; tests/fault-checks-benchmark.test.mjs runs them. */
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/time.h>

#define KERNEL __attribute__((noinline))
#define COUNT 4096
#define ROUNDS 9
#define TARGET_MS 60

typedef struct Node Node;
struct Node {
  Node *next;
  int key, value;
};
typedef struct {
  float position[3], velocity[3], life;
  int alive;
} Particle;
typedef struct Shape Shape;
struct Shape {
  const struct Methods *methods;
  int width, height, area;
};
struct Methods {
  int (*measure)(Shape *);
};

static Node nodes[COUNT];
static Particle particles[COUNT];
static Shape shapes[COUNT], *order[COUNT];
static unsigned char bytes[COUNT * 4], copy[COUNT * 4];
static int numbers[COUNT];
static float matrices[COUNT / 16][16], product[16];
static volatile int sink;

/* A linked list: one load after another, each base register new. */
KERNEL static int list(void) {
  int total = 0;
  for (Node *n = nodes; n; n = n->next) total += n->key ^ n->value;
  return total;
}
/* An update of objects: several fields behind one pointer. */
KERNEL static int fields(void) {
  int alive = 0;
  for (Particle *p = particles; p < particles + COUNT; p++) {
    if (!p->alive) continue;
    p->velocity[1] -= 0.01f;
    for (int k = 0; k < 3; k++) p->position[k] += p->velocity[k] * 0.016f;
    p->life -= 0.0001f;
    alive++;
  }
  return alive;
}
/* Byte loops, the most accesses per instruction. */
KERNEL static int byteLoop(void) {
  unsigned sum = 0;
  for (int k = 0; k < COUNT * 4; k++) {
    copy[k] = bytes[k] ^ 0x5a;
    sum = sum * 31 + copy[k];
  }
  return sum;
}
/* Bounds-checked array accesses through an object, as managed code compiles them. */
typedef struct {
  void *type, *lock, *bounds;
  int length;
  int items[COUNT];
} Array;
static Array array;
KERNEL static int managed(Array *volatile *slot) {
  int total = 0;
  for (int k = 0; k < (*slot)->length; k++) {
    Array *a = *slot;
    if ((unsigned)k >= (unsigned)a->length) abort();
    total += a->items[k];
    if ((unsigned)(a->length - 1 - k) >= (unsigned)a->length) abort();
    a->items[a->length - 1 - k] = total;
  }
  return total;
}
KERNEL static int measure(Shape *shape) { return shape->area = shape->width * shape->height; }
KERNEL static int other(Shape *shape) { return shape->area = shape->width + shape->height; }
static const struct Methods kinds[] = {{measure}, {other}};
/* Virtual calls on objects spread over memory. */
KERNEL static int calls(void) {
  int total = 0;
  for (int k = 0; k < COUNT; k++) total += order[k]->methods->measure(order[k]);
  return total;
}
KERNEL static int transform(void) {
  for (int m = 0; m < COUNT / 16; m++)
    for (int row = 0; row < 4; row++)
      for (int column = 0; column < 4; column++) {
        float sum = 0;
        for (int k = 0; k < 4; k++) sum += matrices[m][row * 4 + k] * matrices[(m + 1) % (COUNT / 16)][k * 4 + column];
        product[row * 4 + column] = sum;
      }
  return (int)product[5];
}
static int compare(const void *a, const void *b) { return *(const int *)a - *(const int *)b; }
KERNEL static int sorting(void) {
  unsigned seed = 7;
  for (int k = 0; k < COUNT; k++) numbers[k] = (seed = seed * 1103515245 + 12345) >> 8;
  /* A heap sort, so the C library's own sort does not count. */
  for (int end = COUNT, start = COUNT / 2; end > 1;) {
    int root, child, value;
    if (start > 0) value = numbers[--start];
    else value = numbers[--end], numbers[end] = numbers[0];
    for (root = start; (child = root * 2 + 1) < end; root = child) {
      if (child + 1 < end && compare(&numbers[child], &numbers[child + 1]) < 0) child++;
      if (value >= numbers[child]) break;
      numbers[root] = numbers[child];
    }
    numbers[root] = value;
  }
  return numbers[COUNT / 2];
}
static Array *volatile slot = &array;
static int runManaged(void) { return managed(&slot); }

static double now(void) {
  struct timeval time;
  gettimeofday(&time, NULL);
  return time.tv_sec * 1e3 + time.tv_usec / 1e3;
}
static void measured(const char *name, int (*kernel)(void)) {
  int turns = 1;
  double best = 1e9;
  for (;;) {
    double start = now();
    for (int k = 0; k < turns; k++) sink += kernel();
    if (now() - start >= TARGET_MS) break;
    turns *= 2;
  }
  for (int round = 0; round < ROUNDS; round++) {
    double start = now();
    for (int k = 0; k < turns; k++) sink += kernel();
    double spent = (now() - start) / turns;
    if (spent < best) best = spent;
  }
  printf("%s %d ns\n", name, (int)(best * 1e6));
}

int main(void) {
  for (int k = 0; k < COUNT; k++) {
    int spread = (k * 1597) % COUNT;
    nodes[spread] = (Node){k + 1 < COUNT ? &nodes[((k + 1) * 1597) % COUNT] : NULL, k, k * 3};
    particles[k] = (Particle){{k, 1, 2}, {1, 2, 3}, 1, k % 8 != 0};
    shapes[k] = (Shape){&kinds[k & 1], k, 3, 0};
    order[k] = &shapes[spread];
    bytes[k] = k * 7;
    matrices[k / 16][k % 16] = k % 5;
  }
  array.length = COUNT;
  nodes[(COUNT - 1) * 1597 % COUNT].next = NULL;
  measured("list", list);
  measured("fields", fields);
  measured("bytes", byteLoop);
  measured("managed", runManaged);
  measured("calls", calls);
  measured("matrices", transform);
  measured("sort", sorting);
  return 0;
}
