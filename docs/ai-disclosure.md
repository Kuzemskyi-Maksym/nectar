# AI disclosure

**In the product: none.** Nectar does not call any AI model. The Artificial Bee Colony is a classical metaheuristic from 2005, not machine learning. Compiling and solving happen on your own machine.

**In development:** this project was built with Claude Code (Anthropic), working from a written brief by Maksym Kuzemskyi. The brief set the idea, the audience, the style of the syntax, the compiler stages, the solver, the examples and the acceptance criteria. Claude Code wrote the code, tests, documentation and the video script, and ran the tests and benchmarks.

**In the video:** the narration is synthetic speech from a local open-source model (see [video/script.md](video/script.md)). The screen recording shows the real playground, operated by a script.

**Numbers:** every measured number in the README and the Devpost text comes from `npm run bench`.

**Code origin:** the solver was written for this project from the published description (Karaboga, 2005). No code was taken from the author's other projects.

## Checked by me

To be ticked by Maksym Kuzemskyi before submitting.

- [ ] I have read the source code and can explain each compiler stage
- [ ] I have written and run a Nectar program of my own
- [ ] I ran `npm test` and `npm run bench` on my computer
- [ ] I opened the playground in a private window and ran every example
- [ ] I read the README, the specification and the design rationale, and agree with them
- [ ] I watched the whole video
- [ ] I read the Devpost text, and it is true
- [ ] I checked the hackathon rules about AI tools and eligibility
