CAL-3 Part B (Lighthouse CI benchmark) assertion profiles. Used only by `.github/workflows/lhci.yml`
on `cal3-lhci/*` branches.

- `recommended.json`: the secondary profile, `lighthouse:recommended`, unchanged.
- `primary.json`: the primary LCP-only fixed budget (`aggregationMethod: "median"`), added once its
  budget is set from 20 runs on `cal3-lhci/main`.
