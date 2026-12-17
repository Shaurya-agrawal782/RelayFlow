-- Atomic Redis Token-Bucket Rate Limiter
-- KEYS[1] = bucket hash key (e.g. rf:ratelimit:wf:<workflowId>:<host>)
-- ARGV[1] = ratePerSec (tokens per second, > 0)
-- ARGV[2] = capacity (max burst tokens, >= 1)
-- ARGV[3] = requestedTokens (default 1)
-- ARGV[4] = optional nowMs override (0 or empty = use Redis TIME)
-- Returns { allowed (1|0), remainingMilliTokens, retryAfterMs }

local rate = tonumber(ARGV[1])
local capacity = tonumber(ARGV[2])
local requested = tonumber(ARGV[3]) or 1
local overrideNow = tonumber(ARGV[4])

if not rate or rate <= 0 then
  rate = 1
end
if not capacity or capacity < 1 then
  capacity = 1
end
if requested < 1 then
  requested = 1
end

local nowMs
if overrideNow and overrideNow > 0 then
  nowMs = overrideNow
else
  local t = redis.call('TIME')
  nowMs = tonumber(t[1]) * 1000 + math.floor(tonumber(t[2]) / 1000)
end

local data = redis.call('HMGET', KEYS[1], 'tokens', 'lastRefillMs')
local tokens = tonumber(data[1])
local lastRefillMs = tonumber(data[2])

if tokens == nil or lastRefillMs == nil then
  tokens = capacity
  lastRefillMs = nowMs
else
  local elapsedMs = math.max(0, nowMs - lastRefillMs)
  local refill = (elapsedMs / 1000.0) * rate
  tokens = math.min(capacity, tokens + refill)
end

local ttlMs = math.max(60000, math.ceil((capacity / rate) * 2000))

if tokens >= requested then
  tokens = tokens - requested
  redis.call('HSET', KEYS[1], 'tokens', tostring(tokens), 'lastRefillMs', tostring(nowMs))
  redis.call('PEXPIRE', KEYS[1], ttlMs)
  return { 1, math.floor(tokens * 1000), 0 }
end

local deficit = requested - tokens
local retryAfterMs = math.max(15, math.ceil((deficit / rate) * 1000))
redis.call('HSET', KEYS[1], 'tokens', tostring(tokens), 'lastRefillMs', tostring(nowMs))
redis.call('PEXPIRE', KEYS[1], ttlMs)
return { 0, math.floor(tokens * 1000), retryAfterMs }
