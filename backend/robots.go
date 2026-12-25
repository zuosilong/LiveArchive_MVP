package main

import "strings"

type robotsRule struct {
	allow   bool
	pattern string
}

type robotsGroup struct {
	agents []string
	rules  []robotsRule
}

func robotsAgentToken(ua string) string {
	ua = strings.TrimSpace(ua)
	i := 0
	for i < len(ua) {
		c := ua[i]
		if (c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z') || (c >= '0' && c <= '9') || c == '_' || c == '-' {
			i++
			continue
		}
		break
	}
	return strings.ToLower(ua[:i])
}

func parseRobotsGroups(body string) []robotsGroup {
	body = strings.TrimPrefix(body, "\ufeff")
	body = strings.ReplaceAll(strings.ReplaceAll(body, "\r\n", "\n"), "\r", "\n")

	var groups []robotsGroup
	var cur *robotsGroup
	inRules := false

	for _, raw := range strings.Split(body, "\n") {
		line, _, _ := strings.Cut(raw, "#")
		line = strings.TrimSpace(line)
		if line == "" {
			continue
		}
		key, val, ok := strings.Cut(line, ":")
		if !ok {
			continue
		}
		key = strings.ToLower(strings.TrimSpace(key))
		val = strings.TrimSpace(val)

		switch key {
		case "user-agent":
			if cur == nil || inRules {
				groups = append(groups, robotsGroup{})
				cur = &groups[len(groups)-1]
				inRules = false
			}
			if val != "" {
				cur.agents = append(cur.agents, strings.ToLower(val))
			}
		case "allow", "disallow":
			if cur == nil {
				// Eventernote publishes rules without any User-agent line; apply them to everyone.
				groups = append(groups, robotsGroup{agents: []string{"*"}})
				cur = &groups[0]
			}
			inRules = true
			if val != "" {
				cur.rules = append(cur.rules, robotsRule{allow: key == "allow", pattern: val})
			}
		}
	}
	return groups
}

func matchRobotsPattern(pattern, target string) bool {
	anchored := strings.HasSuffix(pattern, "$")
	if anchored {
		pattern = pattern[:len(pattern)-1]
	} else {
		pattern += "*"
	}

	pi, ti := 0, 0
	starIdx, matchIdx := -1, 0
	for ti < len(target) {
		if pi < len(pattern) && pattern[pi] == '*' {
			starIdx = pi
			matchIdx = ti
			pi++
		} else if pi < len(pattern) && pattern[pi] == target[ti] {
			pi++
			ti++
		} else if starIdx != -1 {
			pi = starIdx + 1
			matchIdx++
			ti = matchIdx
		} else {
			return false
		}
	}
	for pi < len(pattern) && pattern[pi] == '*' {
		pi++
	}
	return pi == len(pattern)
}

func robotsAllowed(body, ua, target string) bool {
	if target == "" {
		target = "/"
	} else if !strings.HasPrefix(target, "/") {
		target = "/" + target
	}

	myToken := robotsAgentToken(ua)
	var specificRules, wildcardRules []robotsRule
	matchedSpecific := false

	for _, g := range parseRobotsGroups(body) {
		isSpecific, isWildcard := false, false
		for _, a := range g.agents {
			if a == "*" {
				isWildcard = true
			} else if myToken != "" && robotsAgentToken(a) == myToken {
				isSpecific = true
			}
		}
		if isSpecific {
			matchedSpecific = true
			specificRules = append(specificRules, g.rules...)
		} else if isWildcard {
			wildcardRules = append(wildcardRules, g.rules...)
		}
	}

	active := wildcardRules
	if matchedSpecific {
		active = specificRules
	}

	bestLen := -1
	bestAllow := true
	for _, r := range active {
		if !matchRobotsPattern(r.pattern, target) {
			continue
		}
		n := len(r.pattern)
		if n > bestLen || (n == bestLen && r.allow) {
			bestLen = n
			bestAllow = r.allow
		}
	}
	return bestAllow
}
