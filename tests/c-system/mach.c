/* Mach memory, ports, messages, exception ports and thread information. */
#include <mach-o/arch.h>
#include <mach-o/dyld.h>
#include <mach/mach.h>
#include <pthread.h>

#include "check.h"

mach_port_t mach_reply_port(void);

static void memory(void) {
  vm_address_t at = 0, fixed;
  vm_size_t copied = 0;
  vm_offset_t data = 0;
  mach_msg_type_number_t count = 0;
  char text[8] = "";
  mach_port_t task = mach_task_self();
  CHECK(vm_allocate(task, &at, 5000, VM_FLAGS_ANYWHERE) == KERN_SUCCESS);
  CHECK(at && !(at & 4095) && ((char *)at)[8191] == 0);
  strcpy((char *)at, "guest");
  CHECK(vm_read_overwrite(task, at, 6, (vm_address_t)text, &copied) == KERN_SUCCESS);
  CHECK(copied == 6 && !strcmp(text, "guest"));
  CHECK(vm_read(task, at, 6, &data, &count) == KERN_SUCCESS);
  CHECK(count == 6 && !strcmp((char *)data, "guest"));
  CHECK(vm_write(task, at + 100, data, count) == KERN_SUCCESS);
  CHECK(!strcmp((char *)at + 100, "guest"));
  CHECK(vm_copy(task, at, 4096, at + 4096) == KERN_SUCCESS);
  CHECK(!strcmp((char *)at + 4196, "guest"));
  CHECK(vm_deallocate(task, data, count) == KERN_SUCCESS);
  CHECK(vm_read_overwrite(task, data, 6, (vm_address_t)text, &copied) == KERN_INVALID_ADDRESS);
  CHECK(vm_protect(task, at, 8192, FALSE, VM_PROT_READ) == KERN_SUCCESS);
  CHECK(vm_protect(task, at, 8192, FALSE, 64) == KERN_INVALID_ARGUMENT);
  fixed = at;
  CHECK(vm_allocate(task, &fixed, 4096, VM_FLAGS_FIXED) == KERN_NO_SPACE);
  CHECK(vm_deallocate(task, at, 8192) == KERN_SUCCESS);
  CHECK(vm_allocate(task, &fixed, 4096, VM_FLAGS_FIXED) == KERN_SUCCESS && fixed == at);
  CHECK(vm_deallocate(task, fixed, 4096) == KERN_SUCCESS);
}

static mach_port_t receiver(void) {
  mach_port_t name = MACH_PORT_NULL;
  CHECK(mach_port_allocate(mach_task_self(), MACH_PORT_RIGHT_RECEIVE, &name) == KERN_SUCCESS);
  CHECK(mach_port_insert_right(mach_task_self(), name, name, MACH_MSG_TYPE_MAKE_SEND) == KERN_SUCCESS);
  return name;
}

static mach_port_urefs_t references(mach_port_t name, mach_port_right_t right) {
  mach_port_urefs_t count = 99;
  CHECK(mach_port_get_refs(mach_task_self(), name, right, &count) == KERN_SUCCESS);
  return count;
}

static void rights(void) {
  mach_port_t task = mach_task_self(), port = receiver(), other;
  mach_port_type_t type = 0;
  CHECK(references(port, MACH_PORT_RIGHT_SEND) == 1 && references(port, MACH_PORT_RIGHT_RECEIVE) == 1);
  CHECK(mach_port_type(task, port, &type) == KERN_SUCCESS && type == MACH_PORT_TYPE_SEND_RECEIVE);
  CHECK(mach_port_mod_refs(task, port, MACH_PORT_RIGHT_SEND, 2) == KERN_SUCCESS);
  CHECK(references(port, MACH_PORT_RIGHT_SEND) == 3);
  CHECK(mach_port_deallocate(task, port) == KERN_SUCCESS);
  CHECK(references(port, MACH_PORT_RIGHT_SEND) == 2);
  CHECK(mach_port_mod_refs(task, port, MACH_PORT_RIGHT_SEND, -3) == KERN_INVALID_VALUE);
  CHECK(mach_port_mod_refs(task, port, MACH_PORT_RIGHT_RECEIVE, -1) == KERN_SUCCESS);
  CHECK(references(port, MACH_PORT_RIGHT_DEAD_NAME) == 2);
  CHECK(mach_port_destroy(task, port) == KERN_SUCCESS);
  CHECK(mach_port_deallocate(task, port) == KERN_INVALID_NAME);
  CHECK(mach_port_insert_right(task, port, port, MACH_MSG_TYPE_MAKE_SEND) == KERN_INVALID_NAME);
  CHECK(mach_port_allocate(task, MACH_PORT_RIGHT_SEND, &other) == KERN_INVALID_VALUE);
  other = mach_reply_port();
  CHECK(mach_port_deallocate(task, other) == KERN_INVALID_RIGHT);
  CHECK(mach_port_destroy(task, other) == KERN_SUCCESS);
}

typedef struct {
  mach_msg_header_t header;
  int value;
} Request;
typedef struct {
  Request request;
  mach_msg_audit_trailer_t trailer;
} Received;

static void *serve(void *argument) {
  mach_port_t port = *(mach_port_t *)argument;
  for (;;) {
    Received in;
    memset(&in, 0, sizeof in);
    if (mach_msg(&in.request.header, MACH_RCV_MSG, 0, sizeof in, port, MACH_MSG_TIMEOUT_NONE, MACH_PORT_NULL))
      return NULL;
    Request out = {{MACH_MSGH_BITS(MACH_MSGH_BITS_REMOTE(in.request.header.msgh_bits), 0)}, in.request.value * 2};
    out.header.msgh_size = sizeof out;
    out.header.msgh_remote_port = in.request.header.msgh_remote_port;
    out.header.msgh_id = in.request.header.msgh_id + 100;
    mach_msg(&out.header, MACH_SEND_MSG, sizeof out, 0, MACH_PORT_NULL, MACH_MSG_TIMEOUT_NONE, MACH_PORT_NULL);
  }
}

static void messages(void) {
  mach_port_t task = mach_task_self(), port = receiver(), reply = mach_reply_port();
  pthread_t thread;
  Received buffer;
  CHECK(pthread_create(&thread, NULL, serve, &port) == 0);
  for (int value = 1; value <= 3; value++) {
    memset(&buffer, 0, sizeof buffer);
    buffer.request.header.msgh_bits = MACH_MSGH_BITS(MACH_MSG_TYPE_COPY_SEND, MACH_MSG_TYPE_MAKE_SEND_ONCE);
    buffer.request.header.msgh_remote_port = port;
    buffer.request.header.msgh_local_port = reply;
    buffer.request.header.msgh_id = value;
    buffer.request.value = value;
    CHECK(mach_msg(&buffer.request.header, MACH_SEND_MSG | MACH_RCV_MSG, sizeof(Request), sizeof buffer, reply,
                   MACH_MSG_TIMEOUT_NONE, MACH_PORT_NULL) == MACH_MSG_SUCCESS);
    CHECK(buffer.request.value == value * 2 && buffer.request.header.msgh_id == value + 100);
    CHECK(buffer.request.header.msgh_size == sizeof(Request));
    CHECK(buffer.request.header.msgh_local_port == reply);
    CHECK(references(reply, MACH_PORT_RIGHT_SEND_ONCE) == 0);
  }
  CHECK(references(port, MACH_PORT_RIGHT_SEND) == 1);
  CHECK(mach_port_destroy(task, port) == KERN_SUCCESS);
  CHECK(pthread_join(thread, NULL) == 0);
  CHECK(mach_msg(&buffer.request.header, MACH_RCV_MSG | MACH_RCV_TIMEOUT, 0, sizeof buffer, reply, 5,
                 MACH_PORT_NULL) == MACH_RCV_TIMED_OUT);
  CHECK(mach_msg(&buffer.request.header, MACH_RCV_MSG, 0, sizeof buffer, port, 0, MACH_PORT_NULL) ==
        MACH_RCV_INVALID_NAME);
  buffer.request.header.msgh_remote_port = port;
  CHECK(mach_msg(&buffer.request.header, MACH_SEND_MSG, sizeof(Request), 0, 0, 0, 0) == MACH_SEND_INVALID_DEST);
  mach_port_destroy(task, reply);
}

static mach_msg_return_t post(mach_port_t port, int id, mach_msg_option_t options) {
  mach_msg_header_t header = {MACH_MSGH_BITS(MACH_MSG_TYPE_COPY_SEND, 0), sizeof header, port};
  header.msgh_id = id;
  return mach_msg(&header, MACH_SEND_MSG | options, sizeof header, 0, MACH_PORT_NULL, 1, MACH_PORT_NULL);
}

static void portSets(void) {
  mach_port_t task = mach_task_self(), first = receiver(), second = receiver(), set, previous = 9;
  Received buffer;
  CHECK(mach_port_allocate(task, MACH_PORT_RIGHT_PORT_SET, &set) == KERN_SUCCESS);
  CHECK(mach_port_move_member(task, first, set) == KERN_SUCCESS);
  CHECK(mach_port_insert_member(task, second, set) == KERN_SUCCESS);
  CHECK(mach_port_insert_member(task, second, set) == KERN_ALREADY_IN_SET);
  CHECK(post(second, 7, 0) == MACH_MSG_SUCCESS);
  mach_msg_option_t receive = MACH_RCV_MSG | MACH_RCV_LARGE | MACH_RCV_TIMEOUT;
  CHECK(mach_msg(&buffer.request.header, receive, 0, sizeof(mach_msg_header_t), set, 5, 0) == MACH_RCV_TOO_LARGE);
  CHECK(buffer.request.header.msgh_size == sizeof(mach_msg_header_t));
  CHECK(mach_msg(&buffer.request.header, receive, 0, sizeof buffer, set, 5, 0) == MACH_MSG_SUCCESS);
  CHECK(buffer.request.header.msgh_id == 7 && buffer.request.header.msgh_local_port == second);
  CHECK(mach_port_extract_member(task, second, set) == KERN_SUCCESS);
  CHECK(mach_port_extract_member(task, second, set) == KERN_NOT_IN_SET);
  for (int id = 0; id < MACH_PORT_QLIMIT_DEFAULT; id++) CHECK(post(second, id, 0) == MACH_MSG_SUCCESS);
  CHECK(post(second, 5, MACH_SEND_TIMEOUT) == MACH_SEND_TIMED_OUT);
  CHECK(mach_port_request_notification(task, second, MACH_NOTIFY_NO_SENDERS, 1, first, MACH_MSG_TYPE_MAKE_SEND_ONCE,
                                       &previous) == KERN_SUCCESS);
  CHECK(previous == MACH_PORT_NULL);
  CHECK(mach_port_deallocate(task, second) == KERN_SUCCESS);
  CHECK(mach_msg(&buffer.request.header, receive, 0, sizeof buffer, set, 5, 0) == MACH_MSG_SUCCESS);
  CHECK(buffer.request.header.msgh_id == MACH_NOTIFY_NO_SENDERS);
  mach_port_destroy(task, set);
  mach_port_destroy(task, first);
  mach_port_destroy(task, second);
}

static void exceptionPorts(void) {
  mach_port_t task = mach_task_self(), port = receiver();
  exception_mask_t masks[EXC_TYPES_COUNT], mask = EXC_MASK_BAD_ACCESS | EXC_MASK_ARITHMETIC;
  mach_port_t ports[EXC_TYPES_COUNT];
  exception_behavior_t behaviors[EXC_TYPES_COUNT];
  thread_state_flavor_t flavors[EXC_TYPES_COUNT];
  mach_msg_type_number_t count = EXC_TYPES_COUNT;
  CHECK(task_get_exception_ports(task, mask, masks, &count, ports, behaviors, flavors) == KERN_SUCCESS);
  CHECK(count == 1 && masks[0] == mask && ports[0] == MACH_PORT_NULL);
  CHECK(task_set_exception_ports(task, EXC_MASK_BAD_ACCESS, port, EXCEPTION_DEFAULT, THREAD_STATE_NONE) ==
        KERN_SUCCESS);
  count = EXC_TYPES_COUNT;
  CHECK(task_swap_exception_ports(task, mask, port, EXCEPTION_STATE | MACH_EXCEPTION_CODES, 1, masks, &count, ports,
                                  behaviors, flavors) == KERN_SUCCESS);
  CHECK(count == 2 && masks[0] == EXC_MASK_BAD_ACCESS && ports[0] == port && behaviors[0] == EXCEPTION_DEFAULT);
  CHECK(flavors[0] == THREAD_STATE_NONE && masks[1] == EXC_MASK_ARITHMETIC && ports[1] == MACH_PORT_NULL);
  CHECK(task_set_exception_ports(task, mask, port, 9, 0) == KERN_INVALID_ARGUMENT);
  CHECK(task_set_exception_ports(task, mask, MACH_PORT_NULL, EXCEPTION_DEFAULT, 0) == KERN_SUCCESS);
  count = EXC_TYPES_COUNT;
  CHECK(thread_get_exception_ports(mach_thread_self(), mask, masks, &count, ports, behaviors, flavors) ==
        KERN_SUCCESS);
  CHECK(count == 1 && ports[0] == MACH_PORT_NULL);
  mach_port_destroy(task, port);
}

static void information(void) {
  thread_basic_info_data_t basic;
  policy_timeshare_info_data_t share;
  mach_msg_type_number_t count = THREAD_BASIC_INFO_COUNT;
  thread_t thread = pthread_mach_thread_np(pthread_self());
  CHECK(thread_info(thread, THREAD_BASIC_INFO, (thread_info_t)&basic, &count) == KERN_SUCCESS);
  CHECK(count == THREAD_BASIC_INFO_COUNT && basic.policy == POLICY_TIMESHARE);
  CHECK(basic.run_state == TH_STATE_RUNNING && basic.suspend_count == 0);
  count = POLICY_TIMESHARE_INFO_COUNT;
  CHECK(thread_info(mach_thread_self(), THREAD_SCHED_TIMESHARE_INFO, (thread_info_t)&share, &count) == KERN_SUCCESS);
  CHECK(share.base_priority == 31 && share.cur_priority == 31);
  count = 1;
  CHECK(thread_info(thread, THREAD_BASIC_INFO, (thread_info_t)&basic, &count) == KERN_INVALID_ARGUMENT);
  const NXArchInfo *local = NXGetLocalArchInfo();
  CHECK(!strcmp(local->name, "armv7s") && local->cputype == CPU_TYPE_ARM && local->byteorder == NX_LittleEndian);
  CHECK(_dyld_get_image_vmaddr_slide(0) == 0);
}

void checkMach(void) {
  memory();
  rights();
  messages();
  portSets();
  exceptionPorts();
  information();
}
