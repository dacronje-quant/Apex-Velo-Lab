/**
 * APEX VELO // LAB - Per-second samples of saved rides, loaded when they are needed (mixin on VeloApp).
 *
 * The PC sends the ride list without samples, so the app starts fast and small however long the history is. The
 * analytics across rides read each ride's `sampleSummary` (js/velo-ride-summary.js) and give the same numbers.
 * Whatever shows, exports, sends or compares a ride's samples loads them here first. A ride recorded or imported in
 * this session keeps its own, and samples only leave memory when the PC confirmed it has exactly those.
 * Without on-demand rides (the demo, file:// and the Android app, which has its own) nothing here does anything.
 */
(function () {
  const LOADED_MAX = 3; // rides looked at last that keep their samples
  const inMemory = (r) => Array.isArray(r?.samples) && r.samples.length > 0;

  Object.assign(VeloApp.prototype, {
    /** How many samples a ride has, in memory or saved on the PC. */
    storedSampleCount(ride) { return inMemory(ride) ? ride.samples.length : Number(ride?.sampleSummary?.n) || 0; },

    /** The ride has samples on the PC that are not in memory. */
    needsRideDetail(ride) { return !!window.VeloStorage?.onDemand && !inMemory(ride) && this.storedSampleCount(ride) > 0; },

    /** Loads the samples of all these rides, or throws and changes none of them. Returns the rides that got theirs. */
    async loadRideDetail(rides) {
      const want = rides.filter(r => this.needsRideDetail(r));
      if (!want.length) return [];
      const got = await VeloStorage.rideSamples(want.map(r => r.id));
      const without = want.find(r => !got.get(String(r.id))?.length);
      if (without) throw new Error(`The second-by-second data of "${without.title || without.date}" could not be loaded. Reload the app and try again.`);
      const loaded = want.filter(r => !inMemory(r));
      for (const r of loaded) { r.samples = got.get(String(r.id)); VeloStorage.holdSamples(r); }
      return loaded;
    },

    /** Lets go of samples that are saved on the PC and not being looked at. */
    releaseRideDetail(rides) {
      for (const r of rides) if (window.VeloStorage?.holdsSamples?.(r) && r.sampleSummary && !this._viewedRides?.includes(r)) delete r.samples;
    },

    /** Before showing or exporting one ride: true once its samples are in memory (or it has none), false after telling why not. */
    async ensureRideDetail(ride, { quiet = false } = {}) {
      const viewed = this._viewedRides ||= [];
      if (this.needsRideDetail(ride)) {
        try { await this.loadRideDetail([ride]); } catch (e) {
          if (!quiet) this.showToast(`Could not load this ride's second-by-second data: ${e.message}`, 'error');
          return false;
        }
      } else if (!viewed.includes(ride) && !this._syncDetail?.has(ride)) return true;
      this._syncDetail?.delete(ride);
      if (viewed.includes(ride)) viewed.splice(viewed.indexOf(ride), 1);
      viewed.push(ride);
      while (viewed.length > LOADED_MAX) this.releaseRideDetail([viewed.shift()]);
      return true;
    },

    /** Gives rides that were just saved their new summaries. */
    async attachRideSummaries(rides) {
      if (!window.VeloStorage?.onDemand || !rides.length) return;
      const got = await VeloStorage.summaries(rides.map(r => r.id));
      for (const r of rides) if (got[r.id]) r.sampleSummary = got[r.id];
    },

    /** After saving many rides at once: their summaries first, then their samples may leave memory. */
    async settleRideDetail(rides) {
      try { await this.attachRideSummaries(rides); } catch (e) { return; } // they simply stay in memory
      this.releaseRideDetail(rides);
    },

    /** Summaries the start could not wait for: asked for again a little later, then the analytics are drawn again. */
    finishRideSummaries(delay = 3000) {
      if (!window.VeloStorage?.onDemand) return;
      const waiting = () => this.completedWorkouts.filter(r => r.sampleSummary && !r.sampleSummary.v && !r.sampleSummary.ch && !inMemory(r));
      if (!waiting().length) return;
      const timer = setTimeout(async () => {
        try { await this.attachRideSummaries(waiting()); this.refreshAnalytics(); } catch (e) { this.finishRideSummaries(15000); }
      }, delay);
      this._disposers.push(() => clearTimeout(timer));
    }
  });
})();
