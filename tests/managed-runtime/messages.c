/* Mach ports that threads of the task serve and call, as Mono's exception thread does. */
#include <mach/mig_errors.h>
#include <mach/mach_error.h>
#include <unistd.h>

#include "checks.h"

enum { ADD = 100, SILENT = 200, REPLY = 1000, LARGEST = 256 };
typedef struct {
  mach_msg_header_t header;
  NDR_record_t record;
  int values[2];
} Request;
typedef struct {
  mach_msg_header_t header;
  NDR_record_t record;
  kern_return_t status;
  int sum;
} Reply;
typedef union {
  Request request;
  Reply reply;
  char room[LARGEST];
} Buffer;

static volatile int silent;
static boolean_t demultiplex(mach_msg_header_t *in, mach_msg_header_t *out) {
  Request *request = (Request *)in;
  Reply *reply = (Reply *)out;
  out->msgh_bits = MACH_MSGH_BITS(MACH_MSGH_BITS_REMOTE(in->msgh_bits), 0);
  out->msgh_remote_port = in->msgh_remote_port;
  out->msgh_local_port = MACH_PORT_NULL;
  out->msgh_size = sizeof *reply;
  out->msgh_id = in->msgh_id + REPLY;
  reply->status = in->msgh_id == ADD ? KERN_SUCCESS : MIG_NO_REPLY;
  if (in->msgh_id == ADD) reply->sum = request->values[0] + request->values[1];
  else silent++;
  /* The demultiplexer may wait and be scheduled away. */
  usleep(300);
  return TRUE;
}

typedef struct {
  mach_port_t port;
  int once;
  kern_return_t result;
} Server;
static void *serve(void *data) {
  Server *server = data;
  server->result = (server->once ? mach_msg_server_once : mach_msg_server)(
      demultiplex, LARGEST, server->port, MACH_MSG_OPTION_NONE);
  return NULL;
}

static mach_msg_return_t request(mach_port_t port, mach_port_t reply, Buffer *buffer, int id, int a, int b) {
  Request *own = &buffer->request;
  memset(buffer, 0, sizeof *buffer);
  own->header.msgh_bits = MACH_MSGH_BITS(MACH_MSG_TYPE_COPY_SEND, reply ? MACH_MSG_TYPE_MAKE_SEND_ONCE : 0);
  own->header.msgh_remote_port = port;
  own->header.msgh_local_port = reply;
  own->header.msgh_size = sizeof *own;
  own->header.msgh_id = id;
  own->values[0] = a;
  own->values[1] = b;
  if (!reply) return mach_msg_send(&own->header);
  return mach_msg(&own->header, MACH_SEND_MSG | MACH_RCV_MSG, sizeof *own, sizeof *buffer, reply, 5000, 0);
}

static void servers(int once) {
  mach_port_t task = mach_task_self(), port, reply;
  Buffer buffer;
  CHECK(mach_port_allocate(task, MACH_PORT_RIGHT_RECEIVE, &port) == 0);
  CHECK(mach_port_allocate(task, MACH_PORT_RIGHT_RECEIVE, &reply) == 0);
  CHECK(mach_port_insert_right(task, port, port, MACH_MSG_TYPE_MAKE_SEND) == 0);
  Server server = {port, once, -1};
  pthread_t thread;
  CHECK(pthread_create(&thread, NULL, serve, &server) == 0);
  silent = 0;
  if (!once) CHECK(request(port, MACH_PORT_NULL, &buffer, SILENT, 0, 0) == 0);
  for (int k = 0; k < (once ? 1 : 8); k++) {
    CHECK(request(port, reply, &buffer, ADD, k, 5) == 0);
    CHECK(buffer.reply.header.msgh_id == ADD + REPLY && buffer.reply.sum == k + 5);
  }
  CHECK(silent == !once);
  if (!once) CHECK(mach_port_mod_refs(task, port, MACH_PORT_RIGHT_RECEIVE, -1) == 0);
  CHECK(pthread_join(thread, NULL) == 0);
  CHECK(once ? server.result == 0 : (server.result & 0x10004000) == 0x10004000);
  if (once) CHECK(mach_port_mod_refs(task, port, MACH_PORT_RIGHT_RECEIVE, -1) == 0);
  CHECK(mach_port_mod_refs(task, reply, MACH_PORT_RIGHT_RECEIVE, -1) == 0);
}

static void attributes(void) {
  mach_port_t task = mach_task_self(), port, right = 0;
  mach_msg_type_name_t type = 0;
  mach_port_limits_t limits = {0};
  mach_port_status_t status;
  mach_msg_type_number_t count = MACH_PORT_LIMITS_INFO_COUNT;
  CHECK(mach_port_allocate(task, MACH_PORT_RIGHT_RECEIVE, &port) == 0);
  CHECK(mach_port_get_attributes(task, port, MACH_PORT_LIMITS_INFO, (mach_port_info_t)&limits, &count) == 0);
  CHECK(limits.mpl_qlimit == MACH_PORT_QLIMIT_DEFAULT);
  limits.mpl_qlimit = 2;
  CHECK(mach_port_set_attributes(task, port, MACH_PORT_LIMITS_INFO, (mach_port_info_t)&limits, count) == 0);
  CHECK(mach_port_extract_right(task, port, MACH_MSG_TYPE_MAKE_SEND, &right, &type) == 0);
  CHECK(right == port && type == MACH_MSG_TYPE_PORT_SEND);
  Buffer buffer;
  CHECK(request(port, MACH_PORT_NULL, &buffer, 1, 6, 7) == 0);
  CHECK(request(port, MACH_PORT_NULL, &buffer, 2, 8, 9) == 0);
  /* The queue is full at its new limit. */
  CHECK(mach_msg(&buffer.request.header, MACH_SEND_MSG | MACH_SEND_TIMEOUT, sizeof buffer.request, 0, 0, 1, 0) ==
        MACH_SEND_TIMED_OUT);
  count = MACH_PORT_RECEIVE_STATUS_COUNT;
  CHECK(mach_port_get_attributes(task, port, MACH_PORT_RECEIVE_STATUS, (mach_port_info_t)&status, &count) == 0);
  CHECK(status.mps_msgcount == 2 && status.mps_qlimit == 2 && status.mps_srights);
  buffer.request.header.msgh_size = sizeof buffer;
  buffer.request.header.msgh_local_port = port;
  CHECK(mach_msg_receive(&buffer.request.header) == 0);
  CHECK(buffer.request.header.msgh_id == 1 && buffer.request.values[1] == 7);
  CHECK(mach_port_get_attributes(task, 0x7fff, MACH_PORT_RECEIVE_STATUS, (mach_port_info_t)&status, &count) ==
        KERN_INVALID_NAME);
  CHECK(mach_port_deallocate(task, port) == 0);
  CHECK(mach_port_mod_refs(task, port, MACH_PORT_RIGHT_RECEIVE, -1) == 0);
}

void checkMessages(void) {
  servers(1);
  servers(0);
  attributes();
}
