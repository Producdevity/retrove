const Protocol = { Udp: "udp", Tcp: "tcp" } as const;
export interface NamedNumber {
  readonly name: string;
  readonly aliases: readonly string[];
  readonly number: number;
}
export interface Service extends NamedNumber {
  readonly protocol: string;
}

/** The entries of Darwin's /etc/protocols that sockets can use or network code asks about. */
const PROTOCOLS = `
ip 0 IP
icmp 1 ICMP
igmp 2 IGMP
ipencap 4 IP-ENCAP
tcp 6 TCP
egp 8 EGP
udp 17 UDP
rdp 27 RDP
dccp 33 DCCP
ipv6 41 IPV6
ipv6-route 43 IPV6-ROUTE
ipv6-frag 44 IPV6-FRAG
rsvp 46 RSVP
gre 47 GRE
esp 50 ESP
ah 51 AH
ipv6-icmp 58 IPV6-ICMP icmp6
ipv6-nonxt 59 IPV6-NONXT
ipv6-opts 60 IPV6-OPTS
ospf 89 OSPFIGP
ipip 94 IPIP
encap 98 ENCAP
pim 103 PIM
ipcomp 108 IPComp
carp 112 CARP vrrp
l2tp 115 L2TP
sctp 132 SCTP
udplite 136 UDPLite`;

/** The well-known entries of Darwin's /etc/services, each listed there for UDP and then TCP. */
const SERVICES = `
echo 7
discard 9
daytime 13
chargen 19
ftp-data 20
ftp 21
ssh 22
telnet 23
smtp 25
time 37
domain 53
bootps 67
bootpc 68
tftp 69
gopher 70
finger 79
http 80 www www-http
kerberos 88
pop3 110
sunrpc 111
nntp 119
ntp 123
netbios-ns 137
netbios-dgm 138
netbios-ssn 139
imap 143
snmp 161
snmptrap 162
irc 194
ldap 389
https 443
microsoft-ds 445
isakmp 500
printer 515
afpovertcp 548
rtsp 554
nntps 563
submission 587
ipp 631
ldaps 636
rsync 873
ftps-data 989
ftps 990
telnets 992
imaps 993
ircs 994
pop3s 995
socks 1080
ms-sql-s 1433
pptp 1723
radius 1812
mysql 3306
daap 3689
svn 3690
sip 5060
mdns 5353
postgresql 5432`;

function entries(table: string): NamedNumber[] {
  return table
    .trim()
    .split("\n")
    .map((line) => {
      const [name = "", number, ...aliases] = line.split(" ");
      return { name, number: Number(number), aliases };
    });
}
const protocols = entries(PROTOCOLS);
const services: readonly Service[] = entries(SERVICES).flatMap((entry) => [
  { ...entry, protocol: Protocol.Udp },
  { ...entry, protocol: Protocol.Tcp },
]);
const named = (entry: NamedNumber, name: string): boolean =>
  entry.name === name || entry.aliases.includes(name);

export const protocolByName = (name: string) => protocols.find((entry) => named(entry, name));
export const protocolByNumber = (number: number) =>
  protocols.find((entry) => entry.number === number);
/** The first service that matches; without a protocol, either one will do. */
export const serviceByName = (name: string, protocol?: string) =>
  services.find((entry) => named(entry, name) && entry.protocol === (protocol ?? entry.protocol));
export const serviceByPort = (port: number, protocol?: string) =>
  services.find(
    (entry) => entry.number === port && entry.protocol === (protocol ?? entry.protocol),
  );
