# UNI_SEMESTER3 flashcard accuracy replay — other courses

Generated September 24, 2026 with Fasti’s current production flashcard prompt, primary model, fallback, and heuristic deck audit. Isolated local calls only: generated cards were not saved to any user account.

## Pilot method

Generated 15 cards per course (45 total) from the course-specific lecture material listed below. Then reviewed each question, answer, choices, and calculations against those original materials and standard derivations. The built-in deck audit checks format, duplicates, and some low-quality patterns; it does not fact-check answers. This was a small, manually reviewed pilot, not an independent blinded study and not evidence of an app-wide accuracy rate.

Four cards needed edits during review: three COEN 352 cards (harmonic-series grouping precision and two places where a question asked for tight growth but the answer only said Big-O) and one PHYS 204 card (momentum conservation needed the isolated-system/negligible-external-impulse condition). Those are corrected in the decks below. 41/45 cards were accepted unchanged; 4/45 needed a factual-scope or mathematical-precision correction. After correction, no further material issue was found in this 45-card sample. This result does not justify promising 95% accuracy for future generations or all course materials.

The measured cost subtotal across these three decks is **$0.348727**, plus **2 timed-out attempt(s) with unknown usage**. The estimate uses Fasti’s September 2026 Gemini token-rate table, is not a Cloud Billing invoice, and excludes any provider charges for those unknown attempts.
## Sources and generated cost


### COEN311

Topic #2 number systems/signed binary; Topic #2 floating-point representation; Topic #4 SimARM processor/assembly. These materials cover the generated deck; this is not a whole-course coverage claim.

Source files:
- `COEN311/Topic_6d137e4438d3aedcad9e750cfde1199f.pdf`
- `COEN311/Topic_54e92e6165129d9a9ae2c1fe448328fc.pdf`
- `COEN311/Topic_605061f2452990980b60e5a975fe5a43.pdf`

- `flashcards_initial` · gemini-3.5-flash: success; input 20060 tokens, output 3201 tokens; estimated cost $0.116883.
- `flashcards_repair` · gemini-3.5-flash: cancelled_usage_unknown; input unknown tokens, output unknown tokens; estimated cost unknown.
- `flashcards_repair` · gemini-3.1-flash-lite: success; input 20143 tokens, output 2125 tokens; estimated cost $0.009046.
- Known token-estimated subtotal for this deck: **$0.125928**. This excludes any timed-out attempt with unknown provider usage.

The heuristic audit rejected four initial cards (one administrative and three low-quality), prompting a repair. The higher-cost repair attempt timed out without usage metadata; the Flash-Lite fallback completed the deck.

#### 1. Floating-Point Representation · shortAnswer

**Question:** Convert the decimal number 13.625 to IEEE 754 single-precision floating point format (binary representation).

**Answer:** 13.625 = 1101.101 binary. Normalized: 1.101101 x 2^{3}. E' = 3 + 127 = 130 = 10000010. Mantissa M = 1011010... S=0. Result: 0 10000010 10110100000000000000000.

#### 2. SimARM Instruction Set · flashcard

**Question:** In SimARM, what is the formula to calculate the branch target address if a b label instruction is located at address PC?

**Answer:** Target = PC + 4 + (2 * disp8), where disp8 is a signed 8-bit displacement extracted from the machine instruction.

#### 3. SimARM Arithmetic · multipleChoice

**Question:** What does the SimARM 'mul R1, R3' instruction produce if R1 = -1 and R3 = 6?

**Answer:** 0xFFFFFFFA

**Choices:** 0x00000006 | 0xFFFFFFFA | 0xFFFFFFFE | 0x000000FA

**Explanation:** Multiplying -1 (0xFFFFFFFF) by 6 (0x00000006) results in -6. In 32-bit two's complement, -6 is represented as 0xFFFFFFFA. The product is sign-extended to 64 bits, but only the lower 32 bits are stored in R1.

#### 4. SimARM Instruction Encoding · shortAnswer

**Question:** A SimARM instruction 'ldr R0, =label' is located at PC = 0x0004. The label points to address 0x000C. Calculate the immediate value (imm8) encoded in the instruction.

**Answer:** Using the formula: label = Align(PC,4) + (4 * imm8). Align(0x0004, 4) = 8. 0x000C = 8 + (4 * imm8). 4 = 4 * imm8. imm8 = 1.

#### 5. SimARM Control · multipleChoice

**Question:** Which condition must be met for the SimARM 'bgt label' instruction to branch to the target?

**Answer:** (Z = 0) & (N = V)

**Choices:** (Z = 1) | (Z = 0) | (Z = 0) & (N = V) | (N != V)

**Explanation:** In signed arithmetic, 'greater than' is true if the result is not zero (Z=0) and the negative flag equals the overflow flag (N=V), indicating the result is positive.

#### 6. Signed Binary Arithmetic · shortAnswer

**Question:** Perform binary addition on two 8-bit signed numbers: 01000110 (+70) + 01010000 (+80). Does overflow occur? Explain.

**Answer:** Sum = 10010110. Overflow occurs because the carry into the sign bit (1) is not equal to the carry out of the sign bit (0). The result is technically +150, but in 8-bit signed range it exceeds limits.

#### 7. SimARM Memory Access · flashcard

**Question:** Given SimARM instruction 'ldr R1, [R3, #12]', what is the effective memory address accessed?

**Answer:** The effective address is [R3 + (4 * imm5)]. Since #12 is the displacement, imm5 is 3 (3 * 4 = 12). The address is R3 + 12.

#### 8. Signed Binary Arithmetic · multipleChoice

**Question:** Which of the following defines a negative number correctly in 8-bit signed 2's complement?

**Answer:** Invert all bits of the positive magnitude and add 1.

**Choices:** Set the MSB to 1 and keep the magnitude bits as is. | Invert all bits of the positive magnitude. | Invert all bits of the positive magnitude and add 1. | Subtract the positive number from 255.

**Explanation:** Two's complement is defined by taking the one's complement (flipping all bits) and adding 1 to the result, ensuring there is only one representation for zero.

#### 9. SimARM Arithmetic · shortAnswer

**Question:** Trace the execution of SimARM code 'sub R1, R1, R2' where R1=10 and R2=4. What is the value in R1 after execution?

**Answer:** R1 = R1 - R2 = 10 - 4 = 6.

#### 10. SimARM Architecture · shortAnswer

**Question:** What is the purpose of sign extension in SimARM when handling branch displacements?

**Answer:** It allows an 8-bit displacement (which must fit in a 16-bit instruction) to be treated as a 32-bit signed value when calculating the target address, enabling jumps to both previous and subsequent memory locations.

#### 11. Signed Binary Numbers · multipleChoice

**Question:** A system uses 8-bit signed integer representation. If the value is $-14_{10}$, what are its 8-bit binary representations in signed 1's complement and signed 2's complement respectively?

**Answer:** 1's complement: 1111 0001; 2's complement: 1111 0010

**Choices:** 1's complement: 1111 0001; 2's complement: 1111 0010 | 1's complement: 1111 0001; 2's complement: 1111 0001 | 1's complement: 1000 1110; 2's complement: 1111 0010 | 1's complement: 1111 0010; 2's complement: 1111 0001

**Explanation:** For +14, the binary is 0000 1110. In 1's complement, we invert all bits of the positive number to get 1111 0001. In 2's complement, we add 1 to the 1's complement result, yielding 1111 0010.

#### 12. IEEE 754 Representation · flashcard

**Question:** In the IEEE 754 single-precision float standard, what specific values or conditions are represented when the biased exponent E' equals 255?

**Answer:** If the mantissa M = 0, it represents infinity (positive or negative infinity depending on the sign bit S). If the mantissa M is not equal to 0, it represents Not a Number (NaN).

#### 13. Memory Alignment · multipleChoice

**Question:** In the SimARM architecture, what are the strict address boundary alignment constraints for 16-bit instructions and 32-bit data in main memory?

**Answer:** Instruction addresses must be multiples of 2; 32-bit data addresses must be multiples of 4.

**Choices:** Instruction addresses must be multiples of 2; 32-bit data addresses must be multiples of 4. | Instruction addresses must be multiples of 4; 32-bit data addresses must be multiples of 2. | Both instruction and data addresses must be multiples of 2. | Both instruction and data addresses must be multiples of 4.

**Explanation:** Based on the SimARM specification, 16-bit instructions must be loaded at addresses that are multiples of 2. 32-bit data words must be loaded at aligned word boundaries, which are multiples of 4.

#### 14. SimARM Arithmetic Tracing · multipleChoice

**Question:** Consider the instruction 'sub R2, R1, R0' executing in SimARM. If R0 = 0x00000005 and R1 = 0xFFFFFFFF (representing -1) before execution, what hexadecimal value will be stored in R2 after execution?

**Answer:** 0xFFFFFFFA

**Choices:** 0xFFFFFFFA | 0xFFFFFFF6 | 0x00000006 | 0x00000004

**Explanation:** The sub instruction performs Rn - Rm (R1 - R0). Mathematically, -1 - 5 = -6. In 32-bit two's complement hexadecimal, -6 is represented as 0xFFFFFFFA.

#### 15. SimARM Decoding · shortAnswer

**Question:** Decode the 16-bit SimARM machine instruction 0x4299 (binary 0100 0010 1001 1001) into its assembly mnemonic and operands.

**Answer:** cmp R1, R3

**Explanation:** The opcode is 0100 with secondary opcode 001010, which matches 'cmp Rn, Rm'. The format is 0100:001010:Rm:Rn. Here, Rm is 011 (R3) and Rn is 001 (R1), yielding 'cmp R1, R3'.

### COEN352

Week 1 algorithms and complexity; Week 2 recursive algorithm design/Towers of Hanoi and Java records. This is a focused subset, not the full course.

Source files:
- `Coen352-midterm/coen352-w1-part1_44846b23b225d0626c732ffa1f3cf9d4.pdf`
- `Coen352-midterm/coen352-w2-part2_7679107e05d87a8337e0010c5d2c6537.pdf`

- `flashcards_initial` · gemini-3.5-flash: success; input 9992 tokens, output 2109 tokens; estimated cost $0.127426.
- `flashcards_repair` · gemini-3.5-flash: success; input 10052 tokens, output 2714 tokens; estimated cost $0.088222.
- Known token-estimated subtotal for this deck: **$0.215648**. This excludes any timed-out attempt with unknown provider usage.

The heuristic audit rejected one initial card and triggered a second full-deck generation.

#### 1. Algorithm Complexity · multipleChoice

**Question:** You are given two arrays A and B, both of size n. The naive disjointness algorithm checks all pairs in O(n^{2}) time. An optimized algorithm first sorts both arrays and then uses a two-pointer traversal. What is the overall time complexity of this optimized algorithm?

**Answer:** O(n \log n)

**Choices:** O(n) | O(n \log n) | O(n^{2}) | O(2^{n})

**Explanation:** Sorting both arrays of size n takes O(n \log n) time. The subsequent two-pointer traversal takes O(n) linear time. The total time complexity is dominated by the sorting step, which is O(n \log n).

#### 2. Recursion Analysis · shortAnswer

**Question:** Consider the following recursive Java method to compute the sum of an array A of size n: static int sum(int A[], int n) { if (n == 0) return 0; return A[n - 1] + sum(A, n - 1); } State the recurrence relation T(n) representing the number of addition operations performed by this method, and provide its closed-form time complexity in Big-O notation.

**Answer:** T(n) = T(n - 1) + 1 with T(0) = 0. The closed-form time complexity is O(n).

#### 3. Loop Complexity Analysis · multipleChoice

**Question:** Analyze the time complexity of the following nested loop structure: int work = 0; for (int i = 1; i <= n; i++) { for (int j = 1; j <= n / i; j++) { work++; } } Which of the following represents the tight asymptotic bound of the variable work's final value?

**Answer:** Θ(n log n)

**Choices:** Θ(n) | Θ(n log n) | Θ(n²) | Θ(n² log n)

**Explanation:** The inner loop runs floor(n/i) times, so the total is Σ floor(n/i) = Θ(n Hₙ) = Θ(n log n).

#### 4. Harmonic Series · flashcard

**Question:** What is the asymptotic approximation of the n-th harmonic number H_{n} = \sum_{k=1}^{n} \frac{1}{k} using the natural logarithm and the Euler-Mascheroni constant \gamma?

**Answer:** H_{n} \approx \ln(n) + \gamma

#### 5. Towers of Hanoi · multipleChoice

**Question:** The recurrence relation for the number of moves in the Towers of Hanoi puzzle with n disks is T(n) = 2T(n - 1) + 1 with T(0) = 0. What is the exact closed-form solution for T(n)?

**Answer:** T(n) = 2^{n} - 1

**Choices:** T(n) = 2^{n} | T(n) = 2^{n} - 1 | T(n) = 2^{n-1} + 1 | T(n) = n^{2} - 1

**Explanation:** Expanding T(n) = 2T(n - 1) + 1 recursively gives T(n) = 2^{n}*T(0) + \sum_{i=0}^{n-1} 2^{i}. Since T(0) = 0, the sum of the geometric progression is equal to 2^{n} - 1.

#### 6. Code Tracing · shortAnswer

**Question:** Consider the recursive step of the Towers of Hanoi algorithm: static void TOH(int n, Pole start, Pole goal, Pole temp) { if (n == 0) return; TOH(n-1, start, temp, goal); move(start, goal); TOH(n-1, temp, goal, start); } If we call TOH(3, Pole.A, Pole.C, Pole.B), what are the exact parameter arguments passed to the first nested recursive call made inside this initial call?

**Answer:** TOH(2, Pole.A, Pole.B, Pole.C)

#### 7. Java Records · flashcard

**Question:** In Java, how does the compiler handle fields defined in a record (e.g., record Move(Pole from, Pole to) {}) regarding their mutability, and what are the names of the generated accessor methods for these fields?

**Answer:** The fields are implicitly private and final (immutable). The generated accessor methods have the same names as the fields: from() and to().

#### 8. Java Records · multipleChoice

**Question:** Suppose you have a Java record defined as: record Move(Pole from, Pole to) {}. Which of the following methods is NOT automatically generated by the Java compiler for this record?

**Answer:** setFrom(Pole from)

**Choices:** toString() | equals(Object obj) | hashCode() | setFrom(Pole from)

**Explanation:** Java records are designed to represent immutable data carriers. Therefore, no setter methods like setFrom() are generated, and all fields are implicitly final. Standard methods like toString(), equals(), and hashCode() are automatically generated.

#### 9. Towers of Hanoi · shortAnswer

**Question:** In the classic Towers of Hanoi puzzle with 3 disks initially on Pole 1 (start) to be moved to Pole 3 (goal) using Pole 2 (temp), what is the total number of moves generated, and which specific pole is the first disk (the smallest) moved to in the very first move?

**Answer:** The total number of moves is 2^{3} - 1 = 7. In the first move, the smallest disk is moved from Pole 1 to Pole 3.

#### 10. Harmonic Series · multipleChoice

**Question:** Which of the following statements correctly summarizes the grouping strategy used in the intuitive proof of the divergence of the harmonic series 1 + 1/2 + 1/3 + 1/4 + ...?

**Answer:** After the initial terms, group successive terms as (1/3 + 1/4), then (1/5 + 1/6 + 1/7 + 1/8), and continue with blocks of 2, 4, 8, … terms. Each such block contributes more than 1/2, so infinitely many blocks force the sum to diverge.

**Choices:** Group terms in pairs that each sum to exactly 1. | After the initial terms, group blocks of 2, 4, 8, … terms; each block contributes more than 1/2. | Multiply each term by its successor to show convergence to 0. | Compare the series to a geometric sequence with ratio 2.

**Explanation:** For example, 1/3 + 1/4 > 1/2, and 1/5 + 1/6 + 1/7 + 1/8 > 1/2. Infinitely many blocks each contribute at least 1/2, so the partial sums grow without bound.

#### 11. Two Pointer Algorithm · shortAnswer

**Question:** In the optimized disjoint sets algorithm, after sorting both arrays A and B of size n, a two-pointer loop compares elements (while i < n && j < m) and advances the smaller pointer. What is the worst-case number of comparisons performed during this traversal phase?

**Answer:** The traversal performs at most n + m - 1 comparisons (which is O(n + m) time), as each step increments at least one index pointer.

#### 12. Algorithm Tracing · multipleChoice

**Question:** Given two sorted arrays A = [2, 5, 8] and B = [3, 5, 9], trace the two-pointer disjointness check algorithm. At which elements do the pointers i and j point when the algorithm terminates, and what does it return?

**Answer:** A[1] = 5 and B[1] = 5, returns false

**Choices:** A[1] = 5 and B[1] = 5, returns false | A[2] = 8 and B[2] = 9, returns true | A[0] = 2 and B[0] = 3, returns false | A[1] = 5 and B[0] = 3, returns true

**Explanation:** First, A[0] (2) < B[0] (3), so i increments to 1. Next, A[1] (5) > B[0] (3), so j increments to 1. Finally, A[1] (5) == B[1] (5), which matches, causing the algorithm to return false because they share a common element.

#### 13. Algorithm Properties · flashcard

**Question:** According to the course material, what five essential properties must a finite sequence of precise instructions satisfy to be considered an algorithm?

**Answer:** An algorithm must be finite, unambiguous, executable, produce output, and terminate.

#### 14. Recursion Design · shortAnswer

**Question:** In the recursive Towers of Hanoi implementation, the print or Move record instantiation statement is placed exactly between the two recursive calls: hanoi(n-1, from, aux, to); Move move = new Move(from, to); hanoi(n-1, aux, to, from); Why must this print/move action occur between the recursive calls rather than before the first call?

**Answer:** The print statement represents moving the largest disk of the current subproblem. This disk can only be moved safely after the top n-1 disks have been moved out of the way to the auxiliary pole (which is done by the first recursive call).

#### 15. Complexity Classes · multipleChoice

**Question:** Compare the asymptotic growth rate of the function f(n) = H_{n} (the n-th harmonic number) with the standard complexity classes. Which complexity class best represents its growth?

**Answer:** Θ(log n)

**Choices:** Θ(1) | Θ(log n) | Θ(n) | Θ(n log n)

**Explanation:** Hₙ = ln(n) + γ + o(1), so its growth is Θ(log n).

### PHYS204

Lesson 4 forces/Newton’s laws; Lesson 5 equilibrium; Lesson 9 conservation of momentum/collisions. This is a focused subset, not the full course.

Source files:
- `PHYS204/midterm/PHYS204_L4_02_01_IntroductionToForces.pdf`
- `PHYS204/midterm/PHYS204_L5_02_02_Equilibrium_Transcript.pdf`
- `PHYS204/midterm/PHYS204_L9_02_02_ConservationOfMomentum_Transcript.pdf`

- `flashcards_initial` · gemini-3.5-flash: cancelled_usage_unknown; input unknown tokens, output unknown tokens; estimated cost unknown.
- `flashcards_initial` · gemini-3.1-flash-lite: success; input 13791 tokens, output 2035 tokens; estimated cost $0.007150.
- Known token-estimated subtotal for this deck: **$0.007150**. This excludes any timed-out attempt with unknown provider usage.

The primary-model attempt timed out without usage metadata; the Flash-Lite fallback generated the deck.

#### 1. Forces · flashcard

**Question:** Define the term 'field force' (or 'action-at-a-distance force') and provide one example.

**Answer:** A field force is a force that acts between two objects that are not in physical contact. An example is gravitational force, such as the attraction between the Earth and the Moon.

#### 2. Equilibrium · multipleChoice

**Question:** If the net force acting on an object is zero, which of the following must be true?

**Answer:** The object is in equilibrium and has no acceleration.

**Choices:** The object is at rest. | The object is in equilibrium and has no acceleration. | There are no forces acting on the object. | The velocity of the object is zero.

**Explanation:** A net force of zero implies no acceleration (Newton's second law, F=ma), which is the definition of equilibrium. The object could be moving at a constant velocity, so it is not necessarily at rest.

#### 3. Newton's laws · shortAnswer

**Question:** A 5.0 kg object is pushed by a force of 10.0 N to the right and a force of 6.0 N to the left. Determine the net force acting on the object and its resulting acceleration.

**Answer:** The net force is 10.0 N - 6.0 N = 4.0 N to the right. Using F = ma, the acceleration a = F/m = 4.0 N / 5.0 kg = 0.8 m/s^2 to the right.

#### 4. Drawing Forces · flashcard

**Question:** Why should a free-body diagram represent an object as a single point at the origin of a coordinate system?

**Answer:** Representing the object as a point simplifies the diagram, making it less messy and confusing while ensuring all force vectors acting on that specific object can be clearly drawn from the origin.

#### 5. Equilibrium · multipleChoice

**Question:** A 2 kg object moves at a constant velocity of 5 m/s. What is the net force acting on this object?

**Answer:** 0 N

**Choices:** 10 N | 5 N | 0 N | 2 N

**Explanation:** If an object is moving at a constant velocity, its acceleration is zero. Since F = ma, if a = 0, the net force must be zero.

#### 6. Conservation of momentum · shortAnswer

**Question:** In an explosion where a 10 kg block (initially at rest) breaks into a 6 kg piece moving right at 4 m/s and a 4 kg piece, calculate the velocity of the 4 kg piece.

**Answer:** Conservation of momentum: P_initial = 0. P_final = (6 kg)(4 m/s) + (4 kg)(v) = 0. 24 kg*m/s + 4 kg * v = 0. v = -6 m/s (6 m/s to the left).

#### 7. Conservation of momentum · flashcard

**Question:** State the Law of Conservation of Momentum for a two-object system.

**Answer:** The total initial momentum of the system before a collision (or interaction) equals the total final momentum of the system after the collision: p_A,initial + p_B,initial = p_A,final + p_B,final.

#### 8. Drawing Forces · multipleChoice

**Question:** When drawing a free-body diagram for a box on an inclined plane, where should the tails of the force vectors be placed?

**Answer:** All at the origin of the coordinate system.

**Choices:** At the center of mass of the box drawn to scale. | At the points where the forces are applied on the surface of the box. | All at the origin of the coordinate system. | Only the gravity vector is at the origin; contact forces are at the edges.

**Explanation:** In a free-body diagram, all force vectors acting on the object must be drawn with their tails at the origin of the coordinate system representing the object.

#### 9. Conservation of momentum · shortAnswer

**Question:** A 1000 kg car moving at 20 m/s hits a 2000 kg stationary truck. If they stick together, what is their final velocity?

**Answer:** m1v1_i + m2v2_i = (m1+m2)v_f. (1000 kg)(20 m/s) + (2000 kg)(0) = (3000 kg)v_f. 20000 = 3000v_f. v_f = 6.67 m/s.

#### 10. Forces · flashcard

**Question:** What does the net force vector tell us about the motion of an object?

**Answer:** The net force vector tells us how the motion of an object changes, specifically its acceleration. It does not indicate the current velocity or current direction of motion.

#### 11. Conservation of momentum · multipleChoice

**Question:** In a collision, if object A exerts a force on object B, what is true about the force exerted by object B on object A?

**Answer:** It is equal in magnitude and opposite in direction.

**Choices:** It is zero because the collision is brief. | It is equal in magnitude and same direction. | It is equal in magnitude and opposite in direction. | It is smaller because object A has more momentum.

**Explanation:** According to Newton's third law, for every action, there is an equal and opposite reaction. The forces are always equal in magnitude and opposite in direction.

#### 12. Summing Forces · shortAnswer

**Question:** A box is pulled by a horizontal force of 50 N and a vertical force of 30 N. Calculate the magnitude of the net force.

**Answer:** The net force magnitude is the vector sum: F = sqrt(50^2 + 30^2) = sqrt(2500 + 900) = sqrt(3400) = 58.3 N.

#### 13. Conservation of momentum · flashcard

**Question:** For a two-object collision with negligible net external impulse on the system, what is conserved, and how does kinetic energy behave?

**Answer:** The system’s total momentum is conserved: p_A,i + p_B,i = p_A,f + p_B,f. Kinetic energy is conserved only in an elastic collision; it can decrease in an inelastic collision as energy is transferred to heat, sound, or deformation.

#### 14. Equilibrium · multipleChoice

**Question:** Why must you treat the sum of forces in the x and y directions separately in an equilibrium problem?

**Answer:** Because force is a vector, and the components are independent components of that vector sum.

**Choices:** To satisfy the requirement that mass is scalar. | Because force is a vector, and the components are independent components of that vector sum. | Because gravity only acts in the y-direction. | To make the arithmetic easier to calculate.

**Explanation:** Force is a vector quantity; therefore, the vector sum of all forces being zero requires that the sum of the components in each orthogonal axis also equals zero.

#### 15. Equilibrium · shortAnswer

**Question:** A 5 kg block sits on a horizontal surface with a coefficient of static friction of 0.4. What is the maximum static friction force the block can experience before it moves? (Assume g = 9.8 m/s^2)

**Answer:** Normal force n = mg = (5 kg)(9.8 m/s^2) = 49 N. Max static friction F_f = mu * n = 0.4 * 49 N = 19.6 N.
