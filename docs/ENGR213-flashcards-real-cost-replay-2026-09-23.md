# ENGR 213 flashcards — real generation and cost replay

Generated locally on September 23, 2026 (Toronto time) from the Summer 2026 course outline and the course-specific Ordinary Differential Equations instructor notes, which include suggested problems. The syllabus also lists Zill and Wright, *Advanced Engineering Mathematics*, 7th ed. as the required text; this replay used the 107-page course notes rather than sending the entire 3,543-page textbook.

The model received 54,035 source characters: the complete course outline and 23 selected instructor-note pages (12, 14, 18, 19, 20, 25, 28, 30, 31, 34, 53, 55, 58, 59, 63, 85, 86, 87, 88, 91, 92, 93, 94). It returned 15 cards in 114.8 seconds through Fasti’s existing 15-card prompt and quality audit. This was an isolated call into the server generator; app-account storage and monthly quota were bypassed, and no cards were written to a user account.

## Measured provider usage

| Stage | Model | Result | Input tokens | Output tokens | Reasoning tokens | Token-cost estimate |
|---|---|---|---:|---:|---:|---:|
| flashcards_initial | gemini-3.5-flash | success | 13138 | 2446 | 7479 | $0.119935 |
| flashcards_repair | gemini-3.5-flash | cancelled_usage_unknown (usage unknown) | — | — | — | unknown |
| flashcards_repair | gemini-3.1-flash-lite | success | 13212 | 2379 | — | $0.007559 |

Known token-estimated total: **$0.127494**. One Gemini 3.5 Flash repair attempt timed out after 60 seconds with unknown token usage; it may have incurred additional cost. The real bill for this run is therefore unknown and at least the known $0.127494. These estimates use Fasti’s current Vertex rate table, not a reconciled Cloud Billing invoice.

The initial quality audit retained 10 cards and rejected five as low quality. Fasti then tried a full-deck repair with Gemini 3.5 Flash; that attempt timed out and the configured Gemini 3.1 Flash-Lite fallback returned the final 15-card deck. This demonstrates that a repair can add both cost and over a minute of latency. The audit checks deck structure and heuristic quality, not every mathematical fact; I corrected two wording/accuracy issues below before sharing the deck.

## Cards

### 1. linear equations — flashcard

**Question:** What is the standard form of a first-order linear ordinary differential equation?

**Answer:** The standard form is dy/dx + P(x)y = f(x), where P(x) and f(x) are functions of the independent variable x only.

### 2. undetermined coefficients — multipleChoice

**Question:** Which condition must be met to use the method of undetermined coefficients for a non-homogeneous linear differential equation with constant coefficients, ay'' + by' + cy = g(x)?

**Answer:** The forcing term should be a finite sum of polynomial, exponential, sine, or cosine terms and their polynomial-times-exponential/trigonometric combinations.

**Choices:**
A. The forcing term should be a finite sum of polynomial, exponential, sine, or cosine terms and their polynomial-times-exponential/trigonometric combinations.
B. The function g(x) must be an arbitrary differentiable function.
C. The function g(x) must be a rational function of x.
D. The function g(x) must be the derivative of the homogeneous solution yc.

**Why:** These function families remain within a finite span under differentiation, so substituting a trial particular solution reduces the problem to matching coefficients.

### 3. systems of differential equations — shortAnswer

**Question:** For the system dX/dt = AX, define the characteristic equation used to find the eigenvalues.

**Answer:** The characteristic equation is det(A - λI) = 0, where A is the matrix of coefficients, λ represents the eigenvalues, and I is the identity matrix.

### 4. separable equations — flashcard

**Question:** What is the procedure for solving a separable differential equation dy/dx = g(x)f(y)?

**Answer:** 1. Separate the variables: dy/f(y) = g(x)dx. 2. Integrate both sides: ∫(1/f(y)) dy = ∫g(x)dx + C.

### 5. power series solutions — shortAnswer

**Question:** Calculate the radius of convergence R for a power series ∑ a_n x^n given a_n = 1/n!.

**Answer:** Using R = lim(n→∞) |a_n / a_{n+1}|, we have R = lim(n→∞) |(1/n!) / (1/(n+1)!)| = lim(n→∞) (n+1) = ∞. The radius of convergence is infinity.

### 6. theory of linear equations — flashcard

**Question:** What does the Wronskian of a set of solutions W(y_1, y_2, ..., y_n) indicate?

**Answer:** If the Wronskian is non-zero on an interval, the set of functions is linearly independent on that interval.

### 7. Cauchy-Euler equation — multipleChoice

**Question:** Which transformation is used to solve a Cauchy-Euler equation of the form ax^2 y'' + bxy' + cy = 0?

**Answer:** Assume a solution of the form y = x^m.

**Choices:**
A. Assume a solution of the form y = x^m.
B. Assume a solution of the form y = e^{mx}.
C. Assume a solution of the form y = mx.
D. Assume a solution of the form y = ln(x).

**Why:** For Cauchy-Euler equations, the powers of x match the order of the derivative, which naturally leads to a polynomial characteristic equation in m when y = x^m is substituted.

### 8. homogeneous linear equations with constant coefficients — shortAnswer

**Question:** Find the roots of the characteristic equation for y'' - 5y' + 6y = 0 and write the general solution.

**Answer:** The characteristic equation is m^2 - 5m + 6 = 0, which factors to (m-2)(m-3) = 0. The roots are m=2, m=3. The general solution is y(x) = c_1 e^{2x} + c_2 e^{3x}.

### 9. definition and terminology — flashcard

**Question:** State the definition of an ordinary differential equation (ODE).

**Answer:** An ODE is an equation containing the derivative of one or more dependent variables with respect to one, and only one, independent variable.

### 10. power series solutions — multipleChoice

**Question:** In the context of power series solutions for ODEs, what is an 'ordinary point' x_0?

**Answer:** A point x₀ where the coefficient functions P(x) and Q(x) in y″ + P(x)y′ + Q(x)y = 0 are analytic in a neighborhood of x₀.

**Choices:**
A. A point where the solution y(x) is equal to zero.
B. A point x₀ where the coefficient functions P(x) and Q(x) in y″ + P(x)y′ + Q(x)y = 0 are analytic in a neighborhood of x₀.
C. A point where the Wronskian equals one.
D. A point where the radius of convergence is exactly zero.

**Why:** Analyticity of the normalized coefficients is the condition used by the ordinary-point power-series method; mere differentiability is not enough.

### 11. systems of differential equations — shortAnswer

**Question:** Solve the system dx/dt = 2x + 2y and dy/dt = x + 3y. Identify the characteristic equation.

**Answer:** The matrix A is [[2, 2], [1, 3]]. The characteristic equation is det(A - λI) = det([[2-λ, 2], [1, 3-λ]]) = (2-λ)(3-λ) - 2 = λ^2 - 5λ + 4 = 0.

### 12. theory of linear equations — flashcard

**Question:** When is a set of functions f_1(x), f_2(x), ..., f_n(x) defined as linearly dependent on an interval I?

**Answer:** They are linearly dependent if there exist constants C_1, C_2, ..., C_n, not all zero, such that C_1f_1(x) + C_2f_2(x) + ... + C_nf_n(x) = 0 for all x in I.

### 13. exact equations — shortAnswer

**Question:** If a first-order equation is M(x, y) dx + N(x, y) dy = 0 and is exact, what condition must the partial derivatives satisfy?

**Answer:** The condition for exactness is ∂M/∂y = ∂N/∂x.

### 14. variation of parameters — multipleChoice

**Question:** When using the method of variation of parameters to solve y'' + y = f(x), what is the goal of finding u_1(x) and u_2(x)?

**Answer:** To find a particular solution of the form y_p(x) = u_1(x)y_1(x) + u_2(x)y_2(x), where y_1 and y_2 are the homogeneous solutions.

**Choices:**
A. To find a particular solution of the form y_p(x) = u_1(x)y_1(x) + u_2(x)y_2(x), where y_1 and y_2 are the homogeneous solutions.
B. To find the values of the constant coefficients in the homogeneous equation.
C. To determine the radius of convergence for the power series solution.
D. To transform a non-linear ODE into a linear one.

**Why:** Variation of parameters assumes the coefficients of the homogeneous solutions are functions, which allows solving for any continuous non-homogeneous forcing term f(x).

### 15. Linear Equations — shortAnswer

**Question:** Find the general solution y(x) to the first-order linear differential equation \frac{dy}{dx} - 2y = 3x using an integrating factor.

**Answer:** y(x) = Ce^{2x} - \frac{3}{2}x - \frac{3}{4}

**Why:** The integrating factor is I(x) = e^{-2x}. Multiplying through gives \frac{d}{dx}[y e^{-2x}] = 3x e^{-2x}. Integrating by parts yields y e^{-2x} = -\frac{3}{2}x e^{-2x} - \frac{3}{4}e^{-2x} + C. Multiplying by e^{2x} gives y(x) = Ce^{2x} - \frac{3}{2}x - \frac{3}{4}.
