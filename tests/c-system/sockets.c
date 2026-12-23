/* Vectored messages, shutdown, interface names and address text over the loopback device. */
#include <arpa/inet.h>
#include <net/if.h>
#include <netinet/in.h>
#include <sys/socket.h>
#include <sys/uio.h>
#include <unistd.h>

#include "check.h"

/* The functions behind the macros of the same names. */
extern uint32_t swapLong(uint32_t) __asm("_ntohl");
extern uint16_t swapShort(uint16_t) __asm("_htons");

static struct sockaddr_in local(int fd) {
  struct sockaddr_in address = {sizeof address, AF_INET, 0, {htonl(INADDR_LOOPBACK)}};
  socklen_t size = sizeof address;
  CHECK(bind(fd, (struct sockaddr *)&address, sizeof address) == 0);
  CHECK(getsockname(fd, (struct sockaddr *)&address, &size) == 0);
  return address;
}

static void datagrams(void) {
  int from = socket(AF_INET, SOCK_DGRAM, 0), to = socket(AF_INET, SOCK_DGRAM, 0);
  struct sockaddr_in target = local(to), source;
  struct iovec out[] = {{"ab", 2}, {"", 0}, {"cde", 3}};
  char first[4] = "", second[8] = "";
  struct iovec in[] = {{first, 3}, {second, 7}};
  struct msghdr message = {&target, sizeof target, out, 3};
  CHECK(sendmsg(from, &message, 0) == 5);
  struct msghdr reply = {&source, sizeof source, in, 2, NULL, 0, -1};
  CHECK(recvmsg(to, &reply, 0) == 5);
  CHECK(!strcmp(first, "abc") && !strcmp(second, "de"));
  CHECK(reply.msg_flags == 0 && reply.msg_namelen == sizeof source && source.sin_family == AF_INET);
  FAILS(recvmsg(to, &reply, MSG_DONTWAIT), EAGAIN);
  message.msg_iovlen = 0;
  FAILS(sendmsg(from, &message, 0), EMSGSIZE);
  close(from);
  close(to);
}

static void halfClose(void) {
  int listener = socket(AF_INET, SOCK_STREAM, 0), client = socket(AF_INET, SOCK_STREAM, 0);
  struct sockaddr_in address = local(listener);
  char text[8] = "";
  FAILS(shutdown(client, SHUT_WR), ENOTCONN);
  CHECK(listen(listener, 1) == 0);
  CHECK(connect(client, (struct sockaddr *)&address, sizeof address) == 0);
  int server = accept(listener, NULL, NULL);
  FAILS(shutdown(client, 9), EINVAL);
  CHECK(send(client, "last", 4, 0) == 4);
  CHECK(shutdown(client, SHUT_WR) == 0);
  FAILS(send(client, "x", 1, 0), EPIPE);
  CHECK(recv(server, text, sizeof text, 0) == 4 && !strcmp(text, "last"));
  CHECK(recv(server, text, sizeof text, 0) == 0);
  CHECK(send(server, "still", 5, 0) == 5);
  CHECK(recv(client, text, sizeof text, 0) == 5);
  CHECK(shutdown(client, SHUT_RD) == 0);
  CHECK(recv(client, text, sizeof text, 0) == 0);
  close(server);
  close(client);
  close(listener);
}

static void interfaces(void) {
  char name[IF_NAMESIZE] = "";
  CHECK(if_nametoindex("lo0") == 1);
  CHECK(if_indextoname(1, name) == name && !strcmp(name, "lo0"));
  errno = 0;
  CHECK(!if_indextoname(9, name) && errno == ENXIO);
  struct if_nameindex *list = if_nameindex();
  CHECK(list[0].if_index == 1 && !strcmp(list[0].if_name, "lo0"));
  CHECK(list[1].if_index == 2 && !strcmp(list[1].if_name, "en0"));
  CHECK(list[2].if_index == 0 && list[2].if_name == NULL);
  if_freenameindex(list);
}

static void ipv6(const char *input, const char *expected) {
  struct in6_addr address;
  char text[INET6_ADDRSTRLEN];
  CHECK(inet_pton(AF_INET6, input, &address) == 1);
  CHECK(inet_ntop(AF_INET6, &address, text, sizeof text) == text);
  if (strcmp(text, expected)) CHECK(!expected || !printf("%s became %s\n", input, text));
}

static void addresses(void) {
  char text[4];
  struct in6_addr any = in6addr_any;
  ipv6("::", "::");
  ipv6("::1", "::1");
  ipv6("FE80:0:0:0:1:0:0:2", "fe80::1:0:0:2");
  ipv6("1:0:0:2:0:0:0:3", "1:0:0:2::3");
  ipv6("1:2:3:4:5:6:7:8", "1:2:3:4:5:6:7:8");
  ipv6("1:0:3:4:5:6:7:8", "1:0:3:4:5:6:7:8");
  ipv6("::ffff:10.0.0.7", "::ffff:10.0.0.7");
  ipv6("::1.2.3.4", "::1.2.3.4");
  ipv6("1::", "1::");
  errno = 0;
  CHECK(!inet_ntop(AF_INET6, &any, text, 2) && errno == ENOSPC);
  CHECK(swapLong(0x01020304) == 0x04030201 && swapShort(0x1234) == 0x3412);
}

void checkSockets(void) {
  datagrams();
  halfClose();
  interfaces();
  addresses();
}
