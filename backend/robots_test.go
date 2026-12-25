package main

import "testing"

// Verbatim copy of https://www.eventernote.com/robots.txt as served on 2026-12-25.
const eventernoteRobots = `# See http://www.robotstxt.org/wc/norobots.html for documentation on how to use the robots.txt file
#
# To ban all spiders from the entire site uncomment the next two lines:
# User-Agent: *
# Disallow: /
Disallow: /users/notice
Disallow: /users/timeline
Sitemap: http://www.eventernote.com/sitemap_index.xml
`

func TestRobotsAllowed(t *testing.T) {
	cases := []struct {
		name   string
		robots string
		target string
		want   bool
	}{
		{
			name: "unrelated crawler disallow all does not block LiveArchive",
			robots: `
User-agent: GPTBot
Disallow: /

User-agent: AhrefsBot
Disallow: /

User-agent: *
Disallow: /admin/
`,
			target: "/events/12345",
			want:   true,
		},
		{
			name: "wildcard group disallows matching path",
			robots: `
User-agent: *
Disallow: /events/
`,
			target: "/events/12345",
			want:   false,
		},
		{
			name: "specific LiveArchive group overrides wildcard disallow",
			robots: `
User-agent: LiveArchive
Disallow:

User-agent: *
Disallow: /
`,
			target: "/events/12345",
			want:   true,
		},
		{
			name: "specific LiveArchive group blocks even if wildcard allows",
			robots: `
User-agent: *
Disallow:

User-agent: LiveArchive
Disallow: /users/
`,
			target: "/users/alice/events",
			want:   false,
		},
		{
			name: "wildcard star pattern does not over-block non-matching paths",
			robots: `
User-agent: *
Disallow: /*?sort=
Disallow: /users/*/private
`,
			target: "/users/alice/events",
			want:   true,
		},
		{
			name: "wildcard star pattern blocks matching query path",
			robots: `
User-agent: *
Disallow: /*?page=
`,
			target: "/users/alice/events?page=2",
			want:   false,
		},
		{
			name: "dollar end anchor matches exact end only",
			robots: `
User-agent: *
Disallow: /*.pdf$
Disallow: /events/$
`,
			target: "/events/12345",
			want:   true,
		},
		{
			name: "dollar end anchor blocks exact suffix match",
			robots: `
User-agent: *
Disallow: /*.pdf$
`,
			target: "/files/a.pdf.pdf",
			want:   false,
		},
		{
			name: "dollar end anchor does not match extra suffix",
			robots: `
User-agent: *
Disallow: /*.pdf$
`,
			target: "/files/a.pdf.txt",
			want:   true,
		},
		{
			name: "longest match Allow overrides shorter Disallow",
			robots: `
User-agent: *
Disallow: /events/
Allow: /events/123
`,
			target: "/events/12345",
			want:   true,
		},
		{
			name: "longest match Disallow overrides shorter Allow",
			robots: `
User-agent: *
Allow: /events/
Disallow: /events/123
`,
			target: "/events/12345",
			want:   false,
		},
		{
			name: "equal length tie favors Allow regardless of order",
			robots: `
User-agent: *
Allow: /events/
Disallow: /events/
`,
			target: "/events/12345",
			want:   true,
		},
		{
			name: "equal length tie favors Allow when Disallow comes first",
			robots: `
User-agent: *
Disallow: /events/
Allow: /events/
`,
			target: "/events/12345",
			want:   true,
		},
		{
			name: "grouped user-agents share rules and comments with CRLF and BOM are handled",
			robots: "\ufeff# header comment\r\n" +
				"User-agent: OtherBot # inline\r\n" +
				"User-agent: *\r\n" +
				"Disallow: /places/ # block places\r\n",
			target: "/places/3889",
			want:   false,
		},
		{
			name: "rules before any user-agent apply to all crawlers",
			robots: `
Disallow: /places/
User-agent: OtherBot
Disallow: /events/
`,
			target: "/places/1",
			want:   false,
		},
		{
			name: "rules before any user-agent do not absorb a later group",
			robots: `
Disallow: /places/
User-agent: OtherBot
Disallow: /events/
`,
			target: "/events/12345",
			want:   true,
		},
		{name: "live eventernote blocks notice", robots: eventernoteRobots, target: "/users/notice/events", want: false},
		{name: "live eventernote blocks timeline prefix", robots: eventernoteRobots, target: "/users/timeline_fan/events", want: false},
		{name: "live eventernote allows other users", robots: eventernoteRobots, target: "/users/alice/events?page=2", want: true},
		{name: "live eventernote allows events", robots: eventernoteRobots, target: "/events/12345", want: true},
		{
			name: "multiple matching wildcard groups are combined",
			robots: `
User-agent: *
Disallow: /admin/

User-agent: *
Disallow: /places/
`,
			target: "/places/1",
			want:   false,
		},
		{
			name: "crawl-delay and sitemap do not end a user-agent group",
			robots: `
User-agent: LiveArchive
Crawl-delay: 10
Sitemap: https://example.com/sitemap.xml
User-agent: OtherBot
Disallow: /events/
`,
			target: "/events/1",
			want:   false,
		},
		{
			name: "short unrelated bot token prefix does not falsely match LiveArchive",
			robots: `
User-agent: Live
Disallow: /

User-agent: *
Disallow: /admin/
`,
			target: "/events/1",
			want:   true,
		},
		{
			name: "similar bot name with suffix does not falsely match LiveArchive",
			robots: `
User-agent: LiveArchive-Other
Disallow: /
`,
			target: "/events/1",
			want:   true,
		},
		{
			name: "allow subpath overrides disallow root",
			robots: `
User-agent: *
Disallow: /
Allow: /events/
`,
			target: "/events/456",
			want:   true,
		},
		{
			name: "non-trailing dollar is treated as literal character",
			robots: `
User-agent: *
Disallow: /price$10
`,
			target: "/price$10/item",
			want:   false,
		},
	}

	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			got := robotsAllowed(tc.robots, userAgent, tc.target)
			if got != tc.want {
				t.Fatalf("robotsAllowed(%q) = %v, want %v", tc.target, got, tc.want)
			}
		})
	}
}
