/* What the runtime asks about its image, its process, the device and its memory. */
#include <execinfo.h>
#include <fcntl.h>
#include <mach-o/loader.h>
#include <mach/mach_time.h>
#include <malloc/malloc.h>
#include <net/if.h>
#include <net/if_dl.h>
#include <net/route.h>
#include <netinet/in.h>
#include <stdlib.h>
#include <sys/mount.h>
#include <sys/param.h>
#include <sys/socket.h>
#include <sys/sysctl.h>
#include <sys/utsname.h>
#include <time.h>
#include <unistd.h>

#include "checks.h"

/* <mach-o/getsect.h>, <mach-o/dyld.h> and <ifaddrs.h> as far as they are needed. */
const struct section *getsectbyname(const char *segment, const char *section);
char *getsectdata(const char *segment, const char *section, unsigned long *size);
uint8_t *getsectiondata(const struct mach_header *, const char *, const char *, unsigned long *);
uint8_t *getsegmentdata(const struct mach_header *, const char *, unsigned long *);
const struct segment_command *getsegbyname(const char *segment);
unsigned long get_etext(void);
const struct mach_header *_dyld_get_image_header(uint32_t index);

static int initialized = 7;
static void sections(void) {
  const struct mach_header *header = _dyld_get_image_header(0);
  unsigned long size = 0, address = (unsigned long)&sections;
  const struct section *text = getsectbyname("__TEXT", "__text");
  CHECK(text && !strcmp(text->sectname, "__text"));
  CHECK(address >= text->addr && address < text->addr + text->size);
  CHECK(getsectiondata(header, "__TEXT", "__text", &size) == (uint8_t *)text->addr && size == text->size);
  size = 0;
  CHECK(getsectdata("__TEXT", "__text", &size) == (char *)text->addr && size == text->size);
  uint8_t *data = getsegmentdata(header, "__DATA", &size);
  CHECK(data && (uint8_t *)&initialized >= data && (uint8_t *)&initialized < data + size);
  const struct segment_command *segment = getsegbyname("__TEXT");
  CHECK(segment && segment->vmaddr == (unsigned long)header);
  CHECK(get_etext() == segment->vmaddr + segment->vmsize);
  CHECK(!getsectbyname("__DATA", "__none") && !getsegbyname("__NONE"));
  CHECK(!getsectiondata(header, "__DATA", "__none", &size) && size == 0);
}

/* Unity's generated project asks this whether a debugger is attached. */
static void processes(void) {
  struct kinfo_proc info;
  size_t size = sizeof info;
  int name[] = {CTL_KERN, KERN_PROC, KERN_PROC_PID, getpid()};
  memset(&info, 0xff, sizeof info);
  CHECK(sysctl(name, 4, &info, &size, NULL, 0) == 0 && size == sizeof info);
  CHECK(info.kp_proc.p_pid == getpid() && !(info.kp_proc.p_flag & P_TRACED));
  CHECK(!strncmp(info.kp_proc.p_comm, getprogname(), MAXCOMLEN));
  name[3] = getpid() + 1;
  size = sizeof info;
  CHECK(sysctl(name, 4, &info, &size, NULL, 0) == 0 && size == 0);
}

static void device(void) {
  int mib[CTL_MAXNAME], value = 0;
  size_t length = CTL_MAXNAME, size = 0;
  CHECK(sysctlnametomib("hw.ncpu", mib, &length) == 0 && length == 2);
  CHECK(mib[0] == CTL_HW && mib[1] == HW_NCPU);
  size = sizeof value;
  CHECK(sysctl(mib, length, &value, &size, NULL, 0) == 0 && value == 1);
  CHECK(sysctlbyname("hw.machine", NULL, &size, NULL, 0) == 0 && size > 1);
  char machine[32];
  CHECK(size <= sizeof machine && sysctlbyname("hw.machine", machine, &size, NULL, 0) == 0);
  CHECK(strlen(machine) == size - 1);
  size = 1;
  FAILS(sysctlbyname("hw.machine", machine, &size, NULL, 0), ENOMEM);
  size = sizeof machine;
  FAILS(sysctlbyname("hw.nothing", machine, &size, NULL, 0), ENOENT);
  struct timeval boot;
  int name[] = {CTL_KERN, KERN_BOOTTIME};
  size = sizeof boot;
  CHECK(sysctl(name, 2, &boot, &size, NULL, 0) == 0 && size == sizeof boot);
  CHECK(boot.tv_sec > 0 && boot.tv_sec <= time(NULL));
}

/* The well-known way to a device identifier, which iOS 7 answers with the same address for all. */
static void linkAddress(void) {
  int name[] = {CTL_NET, AF_ROUTE, 0, AF_LINK, NET_RT_IFLIST, (int)if_nametoindex("en0")};
  size_t size = 0;
  CHECK(name[5] != 0);
  CHECK(sysctl(name, 6, NULL, &size, NULL, 0) == 0 && size > 0);
  char *list = malloc(size);
  CHECK(sysctl(name, 6, list, &size, NULL, 0) == 0);
  struct if_msghdr *message = (struct if_msghdr *)list;
  struct sockaddr_dl *address = (struct sockaddr_dl *)(message + 1);
  CHECK(message->ifm_type == RTM_IFINFO && message->ifm_index == name[5]);
  CHECK(address->sdl_family == AF_LINK && address->sdl_nlen == 3 && address->sdl_alen == 6);
  CHECK(!memcmp(address->sdl_data, "en0", 3));
  CHECK(!memcmp(LLADDR(address), "\2\0\0\0\0\0", 6));
  free(list);
}

static void tasks(void) {
  struct mach_task_basic_info info;
  mach_msg_type_number_t count = MACH_TASK_BASIC_INFO_COUNT;
  CHECK(task_info(mach_task_self(), MACH_TASK_BASIC_INFO, (task_info_t)&info, &count) == 0);
  CHECK(count == MACH_TASK_BASIC_INFO_COUNT && info.resident_size > 0 && info.suspend_count == 0);
  struct task_basic_info_64 wide;
  count = TASK_BASIC_INFO_64_COUNT;
  CHECK(task_info(mach_task_self(), TASK_BASIC_INFO_64, (task_info_t)&wide, &count) == 0);
  CHECK(wide.virtual_size > 0 && wide.policy == POLICY_TIMESHARE);
  /* Programs for iOS 4 ask with the flavour's first number, and with 32-bit sizes. */
  struct task_basic_info narrow;
  count = TASK_BASIC_INFO_COUNT;
  CHECK(task_info(mach_task_self(), 5, (task_info_t)&narrow, &count) == 0);
  CHECK(narrow.resident_size > 0 && narrow.policy == POLICY_TIMESHARE);
  struct task_thread_times_info times;
  count = TASK_THREAD_TIMES_INFO_COUNT;
  CHECK(task_info(mach_task_self(), TASK_THREAD_TIMES_INFO, (task_info_t)&times, &count) == 0);
  CHECK(times.user_time.microseconds < 1000000);
  count = 1;
  CHECK(task_info(mach_task_self(), MACH_TASK_BASIC_INFO, (task_info_t)&info, &count) == KERN_FAILURE);
  mach_port_t task = 0;
  int process = 0;
  CHECK(task_for_pid(mach_task_self(), getpid(), &task) == 0 && task == mach_task_self());
  CHECK(pid_for_task(mach_task_self(), &process) == 0 && process == getpid());
  CHECK(task_for_pid(mach_task_self(), getpid() + 1, &task) == KERN_FAILURE);
}

static void processors(void) {
  natural_t processors = 0;
  processor_info_array_t list = NULL;
  mach_msg_type_number_t count = 0;
  mach_port_t host = mach_host_self();
  CHECK(host_processor_info(host, PROCESSOR_CPU_LOAD_INFO, &processors, &list, &count) == 0);
  CHECK(processors == 1 && count == processors * PROCESSOR_CPU_LOAD_INFO_COUNT);
  CHECK(vm_deallocate(mach_task_self(), (vm_address_t)list, count * sizeof *list) == 0);
  CHECK(host_processor_info(host, 99, &processors, &list, &count) == KERN_INVALID_ARGUMENT);
  kernel_version_t version;
  struct utsname name;
  CHECK(uname(&name) == 0);
  CHECK(host_kernel_version(host, version) == 0 && !strcmp(version, name.version));
}

static void allocator(void) {
  malloc_statistics_t before, after;
  malloc_zone_statistics(NULL, &before);
  void *volatile block = malloc(100000);
  malloc_zone_statistics(NULL, &after);
  CHECK(after.size_in_use >= before.size_in_use + 100000 && after.blocks_in_use > before.blocks_in_use);
  CHECK(after.size_allocated >= after.size_in_use);
  struct mstats all = mstats();
  CHECK(all.bytes_used >= 100000 && all.bytes_total == all.bytes_used + all.bytes_free);
  malloc_zone_t *zone = malloc_create_zone(0, 0);
  void *own = malloc_zone_malloc(zone, 64);
  malloc_zone_statistics(zone, &after);
  CHECK(own && after.blocks_in_use == 1 && after.size_in_use >= 64);
  malloc_destroy_zone(zone);
  free(block);
}

static void files(void) {
  struct statfs *mounts = NULL, copy;
  int count = getmntinfo(&mounts, MNT_NOWAIT);
  CHECK(count > 0 && mounts[0].f_blocks > 0 && mounts[0].f_mntonname[0] == '/');
  CHECK(getfsstat(NULL, 0, MNT_NOWAIT) == count);
  CHECK(getfsstat(&copy, sizeof copy, MNT_NOWAIT) == 1 && !strcmp(copy.f_fstypename, mounts[0].f_fstypename));
  char path[1024], text[256] = "";
  snprintf(path, sizeof path, "%s/Documents/trace", getenv("HOME"));
  int file = open(path, O_CREAT | O_RDWR | O_TRUNC, 0600);
  void *frames[4];
  int depth = backtrace(frames, 4);
  CHECK(file >= 0 && depth > 0);
  backtrace_symbols_fd(frames, depth, file);
  CHECK(lseek(file, 0, SEEK_SET) == 0 && read(file, text, sizeof text - 1) > 0);
  CHECK(text[0] == '0' && strchr(text, '\n'));
  close(file);
  unlink(path);
}

void checkSystem(void) {
  sections();
  processes();
  device();
  linkAddress();
  tasks();
  processors();
  allocator();
  files();
}
