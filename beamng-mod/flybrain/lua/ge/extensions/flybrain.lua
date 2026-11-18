-- Fliegenhirn fährt: BeamNG side of the bridge.
-- Every 50 ms of game time: measure where the road is and send it to the fly
-- brain (UDP 127.0.0.1:47100). Apply the steering/pedals the brain sends back
-- (UDP 47101) to the player vehicle. No AI, no hidden driving: if the brain
-- goes quiet the car brakes to a stop.
local M = {}
local logTag = 'flybrain'

local socket = require('socket')

local BRAIN_PORT, OWN_PORT = 47100, 47101
local SEND_EVERY = 0.05        -- s game time
local AHEAD = 18               -- m look-ahead for the road bend
local RAY_MAX, RAY_ANGLE = 40, math.rad(20)
local SPEED_CAP = 35 / 3.6     -- m/s
local CTRL_TIMEOUT = 0.5       -- s wall time without controls -> safety stop
local MAX_JUMP = 20            -- m: bigger jumps are teleports, not progress

local udp
local acc, simTime, seq = 0, 0, 0
local lastPos, lastSpeed, lastDamage = nil, 0, 0
local speedHistory = {}
local driving, lastCtrlAt, released = false, 0, true
local startPos, startRot = nil, nil

local function openSocket()
  if udp then return end
  udp = socket.udp()
  if not udp:setsockname('127.0.0.1', OWN_PORT) then
    log('E', logTag, 'Port ' .. OWN_PORT .. ' belegt – läuft das Spiel zweimal?')
    udp = nil
    return
  end
  udp:settimeout(0)
  log('I', logTag, 'bereit, sende an Gehirn auf Port ' .. BRAIN_PORT)
end

local function horiz(v) return vec3(v.x, v.y, 0) end

-- road centre point, half width and road direction near `pos`
local function roadAt(pos, carDir)
  local n1, n2 = map.findClosestRoad(pos)
  if not n1 or not n2 then return nil end
  local nodes = map.getMap().nodes
  local a, b = nodes[n1], nodes[n2]
  if not a or not b then return nil end
  local p1, p2 = a.pos, b.pos
  local d = p2 - p1
  local len2 = d:squaredLength()
  local t = 0
  if len2 > 1e-6 then t = math.max(0, math.min(1, (pos - p1):dot(d) / len2)) end
  local c = p1 + d * t
  local hw = a.radius + (b.radius - a.radius) * t
  local dir = horiz(d):normalized()
  if carDir and dir:dot(carDir) < 0 then dir = -dir end
  return c, hw, dir
end

local function signedAngle(fwd, right, v)
  return math.atan2(v:dot(right), v:dot(fwd))
end

local function measure(veh, dt)
  local pos = veh:getPosition()
  local up = vec3(0, 0, 1)
  local fwd = horiz(veh:getDirectionVector()):normalized()
  local right = fwd:cross(up):normalized()
  local vel = veh:getVelocity()
  local speed = horiz(vel):length()

  local s = { t = 'senses', seq = seq, time = simTime, speed = speed, pos = { pos.x, pos.y, pos.z },
              edgeL = 0, edgeR = 0, aheadAngle = 0, obstacle = RAY_MAX, onRoad = false, crashed = false, progress = 0 }

  local c, hw, rdir = roadAt(pos, fwd)
  if c then
    local rRight = rdir:cross(up):normalized()
    local lat = horiz(pos - c):dot(rRight) -- + = right of the road centre
    s.edgeL, s.edgeR = hw + lat, hw - lat
    s.onRoad = math.abs(lat) <= hw
    if s.onRoad then s.progress = horiz(vel):dot(rdir) * dt end
    local c2 = roadAt(pos + fwd * AHEAD, fwd)
    if c2 then s.aheadAngle = signedAngle(fwd, right, horiz(c2 - pos)) end
  end

  if lastPos and (pos - lastPos):length() > MAX_JUMP then s.progress = 0 end
  lastPos = pos

  local origin = pos + up * 1.0 + fwd * 2.0
  for _, a in ipairs({ -RAY_ANGLE, 0, RAY_ANGLE }) do
    local dir = fwd * math.cos(a) + right * math.sin(a)
    local hit = castRayStatic(origin, dir, RAY_MAX)
    if hit and hit < s.obstacle then s.obstacle = hit end
  end

  -- crash: damage jumped, or speed dropped hard within 0.2 s
  local obj = map.objects[veh:getID()]
  local damage = (obj and obj.damage) or 0
  table.insert(speedHistory, speed)
  if #speedHistory > 4 then table.remove(speedHistory, 1) end
  if damage - lastDamage > 50 or (speedHistory[1] - speed) > 5 then s.crashed = true end
  lastDamage = damage
  lastSpeed = speed
  return s
end

local function setInputs(veh, steer, throttle, brake)
  veh:queueLuaCommand(string.format(
    "input.event('steering', %.4f, 2) input.event('throttle', %.4f, 2) input.event('brake', %.4f, 2)",
    steer, throttle, brake))
end

local function teleportToStart(veh)
  if not startPos then return end
  spawn.safeTeleport(veh, startPos, startRot)
  lastPos, lastDamage, speedHistory = nil, 0, {}
end

local function storeStart(veh)
  startPos = veh:getPosition()
  startRot = quatFromDir(veh:getDirectionVector(), veh:getDirectionVectorUp())
  log('I', logTag, 'Startpunkt gesetzt')
end

local function handle(msg, veh)
  local m = jsonDecode(msg)
  if type(m) ~= 'table' then return end
  if m.t == 'ctrl' then
    if not driving then log('I', logTag, 'Fliege übernimmt') end
    if not startPos then storeStart(veh) end
    driving, released, lastCtrlAt = true, false, os.clock()
    local throttle = m.throttle or 0
    if lastSpeed >= SPEED_CAP then throttle = 0 end
    setInputs(veh, m.steer or 0, throttle, m.brake or 0)
  elseif m.t == 'reset' then
    teleportToStart(veh)
  elseif m.t == 'setStart' then
    storeStart(veh)
  elseif m.t == 'release' then
    driving = false
    if not released then setInputs(veh, 0, 0, 0); released = true end
    log('I', logTag, 'Fliege gibt ab')
  elseif m.t == 'timeScale' and type(m.value) == 'number' then
    simTimeAuthority.set(math.max(0.1, math.min(1, m.value)))
    log('I', logTag, 'Zeitlupe ' .. tostring(m.value))
  end
end

local function onUpdate(dtReal, dtSim)
  if not udp then openSocket() if not udp then return end end
  local veh = getPlayerVehicle(0)
  if not veh then return end

  -- incoming controls / commands
  while true do
    local msg = udp:receive()
    if not msg then break end
    handle(msg, veh)
  end

  -- safety stop: brain silent while it was driving
  if driving and os.clock() - lastCtrlAt > CTRL_TIMEOUT then
    setInputs(veh, 0, 0, 0.5)
  end

  if not dtSim or dtSim <= 0 then return end -- paused: send nothing
  simTime = simTime + dtSim
  acc = acc + dtSim
  if acc < SEND_EVERY then return end
  local dt = acc
  acc = 0
  seq = seq + 1
  local s = measure(veh, dt)
  udp:sendto(jsonEncode(s), '127.0.0.1', BRAIN_PORT)
end

local function onExtensionLoaded()
  openSocket()
end

local function onExtensionUnloaded()
  if udp then udp:close() udp = nil end
  simTimeAuthority.set(1)
end

M.onUpdate = onUpdate
M.onExtensionLoaded = onExtensionLoaded
M.onExtensionUnloaded = onExtensionUnloaded
return M
