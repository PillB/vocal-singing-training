"""Independent oracle values for tests/node/agreement-stats.test.mjs
(written to tests/fixtures/study-kit/agreement-oracle.json).
Run: python -I qa/eval/oracles/agreement-oracle.py > tests/fixtures/study-kit/agreement-oracle.json
 (scipy 1.18.1, statsmodels 0.15.0, pingouin 0.7.0, scikit-learn)"""
import json, sys
import numpy as np, pandas as pd, pingouin as pg, scipy, statsmodels, sklearn
from statsmodels.stats.inter_rater import cohens_kappa
from sklearn.metrics import cohen_kappa_score
from scipy import stats

rng = np.random.default_rng(20261207)
out = {"generator": "qa/eval/oracles/agreement-oracle.py", "versions": {"scipy": scipy.__version__, "statsmodels": statsmodels.__version__, "pingouin": pg.__version__, "scikit-learn": sklearn.__version__, "numpy": np.__version__}, "kappa": [], "icc": [], "pearson": [], "spearman": []}

def kappa_case(a, b, cats, wt):
    idx = {c: i for i, c in enumerate(cats)}
    t = np.zeros((len(cats), len(cats)))
    for x, y in zip(a, b): t[idx[x], idx[y]] += 1
    r = cohens_kappa(t, wt=wt)
    sk = cohen_kappa_score(a, b, labels=cats, weights=wt)
    assert abs(r.kappa - sk) < 1e-12, (r.kappa, sk)
    return {"a": list(map(int, a)), "b": list(map(int, b)), "categories": cats, "weights": wt, "kappa": float(r.kappa), "se": float(r.std_kappa)}

for wt in ["quadratic", "linear"]:
    for n, noise in [(30, 0.7), (60, 1.2), (25, 0.4)]:
        truth = rng.integers(1, 6, n)
        a = np.clip(np.rint(truth + rng.normal(0, noise, n)), 1, 5).astype(int)
        b = np.clip(np.rint(truth + rng.normal(0.3, noise, n)), 1, 5).astype(int)
        out["kappa"].append(kappa_case(a, b, [1, 2, 3, 4, 5], wt))

def icc_case(m):
    rows = [dict(t=i, r=j, s=v) for i, row in enumerate(m) for j, v in enumerate(row)]
    res = pg.intraclass_corr(data=pd.DataFrame(rows), targets="t", raters="r", ratings="s")
    r = res.set_index("Type").loc["ICC(A,1)"]
    return {"m": m, "icc21": float(r["ICC"]), "ci95": [float(x) for x in r["CI95"]]}

# pingouin rounds CI95 to 2 decimals; the point estimate is exact
for n, k in [(10, 2), (15, 3), (8, 4)]:
    truth = rng.normal(0, 1, n)
    m = [[round(float(truth[i] + rng.normal(0.2 * j, 0.6)), 3) for j in range(k)] for i in range(n)]
    out["icc"].append(icc_case(m))

for n in [12, 20, 40]:
    x = rng.normal(0, 1, n); y = 0.6 * x + rng.normal(0, 0.8, n)
    x = [round(float(v), 4) for v in x]; y = [round(float(v), 4) for v in y]
    p = stats.pearsonr(x, y)
    ci = p.confidence_interval(0.95)
    out["pearson"].append({"x": x, "y": y, "r": float(p.statistic), "ci95": [float(ci.low), float(ci.high)]})
    s = stats.spearmanr(x, y)
    out["spearman"].append({"x": x, "y": y, "rho": float(s.statistic)})

# ties for Spearman (integer ratings)
x = [1, 2, 2, 3, 3, 3, 4, 5, 5, 1]; y = [2, 2, 3, 3, 4, 3, 5, 4, 5, 1]
out["spearman"].append({"x": x, "y": y, "rho": float(stats.spearmanr(x, y).statistic)})
json.dump(out, sys.stdout, indent=1)
