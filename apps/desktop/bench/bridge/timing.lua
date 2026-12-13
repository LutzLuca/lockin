-- Benchmark timing and movie-end exit hook. Expects LOCKIN_BENCH_* globals.
do
  local warmup = LOCKIN_BENCH_WARMUP
  local targetEnd = LOCKIN_BENCH_TARGET
  local reportPath = LOCKIN_BENCH_REPORT
  local started = false
  local startClock = 0
  local startFrame = 0
  local done = false
  local frames = 0

  event.onframeend(function()
    if done then
      return
    end
    frames = frames + 1
    local f = emu.framecount()
    if not started and frames >= warmup then
      started = true
      startClock = os.clock()
      startFrame = f
      return
    end
    local modeOk, mode = pcall(movie.mode)
    local movieEnded = modeOk and mode ~= "PLAY"
    if started and (frames >= targetEnd or movieEnded) then
      done = true
      local elapsed = os.clock() - startClock
      local fh = io.open(reportPath, "wb")
      if fh then
        fh:write(
          string.format(
            '{"startFrame":%d,"endFrame":%d,"measuredFrames":%d,"luaElapsedSec":%.6f,"reason":"%s"}',
            startFrame,
            f,
            math.max(0, f - startFrame),
            elapsed,
            movieEnded and "movie_ended" or "target_frame"
          )
        )
        fh:close()
      end
      client.exit()
    end
  end)
end
