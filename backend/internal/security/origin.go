package security

import (
	"net"
	"net/url"
	"sort"
	"strings"
)

var cgnatCIDR *net.IPNet

func init() {
	_, cgnatCIDR, _ = net.ParseCIDR("100.64.0.0/10")
}

// IsPrivateOrLoopbackIP reports whether ip is loopback, RFC1918 private, link-local, or CGNAT.
func IsPrivateOrLoopbackIP(ip net.IP) bool {
	if ip == nil {
		return false
	}
	if ip.IsLoopback() || ip.IsPrivate() || ip.IsLinkLocalUnicast() {
		return true
	}
	if cgnatCIDR != nil && cgnatCIDR.Contains(ip) {
		return true
	}
	return false
}

// IsAllowedOrigin allows empty origin, exact allowlist entries, exact same-origin host,
// and loopback/private LAN http(s) origins while strictly blocking arbitrary external sites.
func IsAllowedOrigin(origin string, reqHost string, allowed []string) bool {
	origin = strings.TrimSpace(origin)
	if origin == "" {
		return true
	}
	for _, a := range allowed {
		if origin == a {
			return true
		}
	}
	u, err := url.Parse(origin)
	if err != nil {
		return false
	}
	if u.Scheme != "http" && u.Scheme != "https" {
		return false
	}
	if reqHost != "" && strings.EqualFold(u.Host, reqHost) {
		return true
	}
	hostname := strings.ToLower(u.Hostname())
	if hostname == "localhost" {
		return true
	}
	ip := net.ParseIP(hostname)
	if ip == nil {
		return false
	}
	return IsPrivateOrLoopbackIP(ip)
}

// LocalLANIPs returns sorted active non-loopback private IPv4 addresses on this machine.
func LocalLANIPs() []string {
	ifaces, err := net.Interfaces()
	if err != nil {
		return nil
	}
	seen := make(map[string]struct{})
	ips := make([]string, 0)
	for _, iface := range ifaces {
		if iface.Flags&net.FlagUp == 0 || iface.Flags&net.FlagLoopback != 0 {
			continue
		}
		nameLower := strings.ToLower(iface.Name)
		// Skip common virtual/docker/tunnel adapters unless no others exist.
		if strings.HasPrefix(nameLower, "docker") || strings.HasPrefix(nameLower, "veth") || strings.HasPrefix(nameLower, "br-") {
			continue
		}
		addrs, err := iface.Addrs()
		if err != nil {
			continue
		}
		for _, addr := range addrs {
			ipNet, ok := addr.(*net.IPNet)
			if !ok {
				continue
			}
			ip4 := ipNet.IP.To4()
			if ip4 == nil || ip4.IsLoopback() || !ip4.IsPrivate() {
				continue
			}
			s := ip4.String()
			if _, exists := seen[s]; !exists {
				seen[s] = struct{}{}
				ips = append(ips, s)
			}
		}
	}
	sort.Strings(ips)
	return ips
}
