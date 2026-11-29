"""Run independent analyze.fit() calls (bootstrap, cross-validation folds,
variants) in parallel worker processes. WORKERS env var: default all cores
but 8, so the machine stays usable. Each worker gets the data once and keeps
numpy single-threaded, so workers don't fight over cores."""
import os
from concurrent.futures import ProcessPoolExecutor

WORKERS = int(os.environ.get("WORKERS", max(1, (os.cpu_count() or 4) - 8)))
_D = {}


def _init(ds, args):
    import analyze as A
    if ds:
        A.use(ds)
    _D["args"] = args


def _fit(job):
    import analyze as A
    kw, keys = job
    F = A.fit(*_D["args"], **kw)
    if keys is not None:
        return {k: F[k] for k in keys}
    F.pop("skill_x", None)          # the caller has it; don't ship it back
    return F


def fits(args, jobs, ds=None):
    """args: the positional arguments of analyze.fit (players, tgt, pinfo,
    mapinfo, obs, stats_obs). jobs: list of (kwargs, keys or None). Returns
    one result per job, in order: the whole fit dict (minus skill_x, which is
    put back from kwargs) or only the listed keys."""
    if not jobs:
        return []
    for v in ("OMP_NUM_THREADS", "OPENBLAS_NUM_THREADS", "MKL_NUM_THREADS"):
        os.environ.setdefault(v, "1")      # inherited by the workers
    n = min(WORKERS, len(jobs))
    with ProcessPoolExecutor(n, initializer=_init, initargs=(ds, args)) as ex:
        out = list(ex.map(_fit, jobs))
    for (kw, keys), F in zip(jobs, out):
        if keys is None:
            F["skill_x"] = kw.get("skill_x")
    return out
