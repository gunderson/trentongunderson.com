(function () {
  var button = document.getElementById('tune');
  if (!button) return;

  var audio = null;
  var notes = [];
  var duration = 0;
  var playing = false;
  var timer = null;
  var loopStart = 0;
  var nextIndex = 0;
  var loaded = null;

  function readVar(view, state) {
    var value = 0;
    var bite;
    do {
      bite = view.getUint8(state.pos++);
      value = (value << 7) | (bite & 0x7f);
    } while (bite & 0x80);
    return value;
  }

  function ticksToSeconds(tick, tempos, division) {
    var seconds = 0;
    var lastTick = 0;
    var micros = 500000;
    for (var i = 0; i < tempos.length; i++) {
      if (tempos[i].tick >= tick) break;
      seconds += ((tempos[i].tick - lastTick) * micros) / division / 1000000;
      lastTick = tempos[i].tick;
      micros = tempos[i].us;
    }
    seconds += ((tick - lastTick) * micros) / division / 1000000;
    return seconds;
  }

  function parseMidi(buffer) {
    var view = new DataView(buffer);
    var state = { pos: 0 };
    function readStr(n) {
      var text = '';
      for (var i = 0; i < n; i++) text += String.fromCharCode(view.getUint8(state.pos++));
      return text;
    }
    function read32() {
      var value = view.getUint32(state.pos);
      state.pos += 4;
      return value;
    }
    function read16() {
      var value = view.getUint16(state.pos);
      state.pos += 2;
      return value;
    }

    if (readStr(4) !== 'MThd') throw new Error('Not a MIDI file');
    var headerLen = read32();
    read16();
    var trackCount = read16();
    var division = read16();
    state.pos += headerLen - 6;
    if (division & 0x8000) throw new Error('Unsupported MIDI timing');

    var tempos = [{ tick: 0, us: 500000 }];
    var pending = {};
    var parsed = [];

    for (var track = 0; track < trackCount; track++) {
      if (readStr(4) !== 'MTrk') throw new Error('Bad MIDI track');
      var length = read32();
      var end = state.pos + length;
      var tick = 0;
      var running = 0;
      while (state.pos < end) {
        tick += readVar(view, state);
        var status = view.getUint8(state.pos);
        if (status < 0x80) {
          status = running;
        } else {
          state.pos++;
          if (status < 0xf0) running = status;
        }
        if (status === 0xff) {
          var meta = view.getUint8(state.pos++);
          var metaLen = readVar(view, state);
          if (meta === 0x51 && metaLen === 3) {
            var us = (view.getUint8(state.pos) << 16) | (view.getUint8(state.pos + 1) << 8) | view.getUint8(state.pos + 2);
            tempos.push({ tick: tick, us: us });
          }
          state.pos += metaLen;
        } else if (status === 0xf0 || status === 0xf7) {
          state.pos += readVar(view, state);
        } else {
          var kind = status & 0xf0;
          var channel = status & 0x0f;
          var data1 = view.getUint8(state.pos++);
          var data2 = 0;
          if (kind !== 0xc0 && kind !== 0xd0) data2 = view.getUint8(state.pos++);
          var key = channel + ':' + data1;
          if (kind === 0x90 && data2 > 0) {
            pending[key] = { tick: tick, vel: data2 };
          } else if (kind === 0x80 || (kind === 0x90 && data2 === 0)) {
            var start = pending[key];
            if (start) {
              parsed.push({
                tick: start.tick,
                endTick: tick,
                pitch: data1,
                vel: start.vel
              });
              delete pending[key];
            }
          }
        }
      }
      state.pos = end;
    }

    tempos.sort(function (a, b) { return a.tick - b.tick; });
    var song = parsed.map(function (note) {
      return {
        time: ticksToSeconds(note.tick, tempos, division),
        dur: Math.max(0.06, ticksToSeconds(note.endTick, tempos, division) - ticksToSeconds(note.tick, tempos, division)),
        pitch: note.pitch,
        vel: note.vel
      };
    }).sort(function (a, b) { return a.time - b.time; });
    var endTime = 0;
    song.forEach(function (note) {
      endTime = Math.max(endTime, note.time + note.dur);
    });
    return { notes: song, duration: endTime + 0.6 };
  }

  function loadSong() {
    if (!loaded) {
      loaded = fetch('/music/fur-elise.mid').then(function (response) {
        if (!response.ok) throw new Error('missing midi');
        return response.arrayBuffer();
      }).then(parseMidi).then(function (song) {
        notes = song.notes;
        duration = song.duration;
      });
    }
    return loaded;
  }

  function playNote(when, note) {
    var osc = audio.createOscillator();
    var gain = audio.createGain();
    osc.type = 'triangle';
    osc.frequency.value = 440 * Math.pow(2, (note.pitch - 69) / 12);
    var peak = 0.16 * (0.45 + 0.55 * (note.vel / 127));
    gain.gain.setValueAtTime(0.0001, when);
    gain.gain.exponentialRampToValueAtTime(peak, when + 0.015);
    gain.gain.exponentialRampToValueAtTime(0.0001, when + note.dur);
    osc.connect(gain);
    gain.connect(audio.destination);
    osc.start(when);
    osc.stop(when + note.dur + 0.02);
  }

  function scheduler() {
    if (!playing) return;
    var now = audio.currentTime;
    var songTime = now - loopStart;
    if (songTime >= duration) {
      loopStart += duration;
      nextIndex = 0;
      songTime = now - loopStart;
    }
    var horizon = songTime + 0.9;
    while (nextIndex < notes.length && notes[nextIndex].time < horizon) {
      var note = notes[nextIndex++];
      var when = loopStart + note.time;
      if (when >= now - 0.03) playNote(when, note);
    }
    timer = setTimeout(scheduler, 200);
  }

  function setPlaying(on) {
    playing = on;
    button.classList.toggle('is-playing', on);
    button.setAttribute('aria-pressed', on ? 'true' : 'false');
    button.textContent = on ? '♪ Für Elise is playing ♪' : '♪ Play Für Elise ♪';
  }

  function stop() {
    clearTimeout(timer);
    setPlaying(false);
    if (audio && audio.state === 'running') audio.suspend();
  }

  function start() {
    return loadSong().then(function () {
      if (!audio) audio = new AudioContext();
      return audio.resume();
    }).then(function () {
      if (!audio || audio.state !== 'running') return false;
      if (playing) return true;
      clearTimeout(timer);
      loopStart = audio.currentTime + 0.05;
      nextIndex = 0;
      setPlaying(true);
      scheduler();
      return true;
    }).catch(function () {
      button.textContent = '♪ Für Elise did not load ♪';
      return false;
    });
  }

  function playOnFirstGesture() {
    function go(event) {
      if (playing) {
        document.removeEventListener('pointerdown', go);
        document.removeEventListener('keydown', go);
        return;
      }
      if (event.target && event.target.closest && event.target.closest('#tune')) return;
      document.removeEventListener('pointerdown', go);
      document.removeEventListener('keydown', go);
      start();
    }
    document.addEventListener('pointerdown', go);
    document.addEventListener('keydown', go);
  }

  button.addEventListener('click', function () {
    if (playing) stop();
    else start();
  });

  start().then(function (started) {
    if (!started) playOnFirstGesture();
  });
})();
