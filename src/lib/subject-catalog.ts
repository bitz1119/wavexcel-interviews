import type {
  InterviewTemplate,
  TemplateQuestion,
} from "@/lib/interview-templates";

/**
 * College subject catalog.
 *
 * Faculty pick one or more subjects, a difficulty level and a length, and
 * `buildSubjectInterview` turns that choice into an interview template that
 * the existing interview pipeline (AI interviewer, reports, invites) runs
 * unchanged.
 */

export type SubjectLevel = 1 | 2 | 3;

export const SUBJECT_LEVELS: {
  value: SubjectLevel;
  label: string;
  hint: string;
}[] = [
  { value: 1, label: "Foundation", hint: "1st/2nd year — core concepts and definitions" },
  { value: 2, label: "Placement-ready", hint: "Final year — applied questions asked in campus drives" },
  { value: 3, label: "Advanced", hint: "Top recruiters / higher studies — depth and trade-offs" },
];

export interface SubjectQuestion extends Omit<TemplateQuestion, "order"> {
  level: SubjectLevel;
}

export interface Subject {
  id: string;
  name: string;
  department: DepartmentId;
  description: string;
  topics: string[];
  criteria: { name: string; description: string }[];
  questions: SubjectQuestion[];
}

export type DepartmentId =
  | "cse"
  | "data-ai"
  | "ece"
  | "eee"
  | "mech"
  | "civil"
  | "mgmt"
  | "commerce"
  | "placement";

export const DEPARTMENTS: { id: DepartmentId; name: string; icon: string }[] = [
  { id: "cse", name: "Computer Science & IT", icon: "Code2" },
  { id: "data-ai", name: "Data Science & AI", icon: "BrainCircuit" },
  { id: "ece", name: "Electronics & Communication", icon: "Cpu" },
  { id: "eee", name: "Electrical Engineering", icon: "Zap" },
  { id: "mech", name: "Mechanical Engineering", icon: "Cog" },
  { id: "civil", name: "Civil Engineering", icon: "Building2" },
  { id: "mgmt", name: "Management (BBA/MBA)", icon: "Briefcase" },
  { id: "commerce", name: "Commerce & Finance", icon: "IndianRupee" },
  { id: "placement", name: "Placement Readiness", icon: "GraduationCap" },
];

const open = (text: string, level: SubjectLevel, description?: string): SubjectQuestion => ({
  text,
  level,
  type: "OPEN_ENDED",
  probeOnShort: true,
  isRequired: true,
  ...(description ? { description } : {}),
});

const single = (text: string, level: SubjectLevel, options: string[]): SubjectQuestion => ({
  text,
  level,
  type: "SINGLE_CHOICE",
  isRequired: true,
  options: options.map((o) => ({ label: o, value: o })),
});

const coding = (
  text: string,
  level: SubjectLevel,
  description?: string,
  graded?: Pick<SubjectQuestion, "starterCode" | "testCases">,
): SubjectQuestion => ({
  text,
  level,
  type: "CODING",
  probeOnShort: true,
  isRequired: true,
  ...(description ? { description } : {}),
  ...(graded ?? {}),
});

/** Python starter code for stdin/stdout auto-graded questions. */
const py = (code: string) => ({ language: "python", code: code.trim() + "\n" });
const tc = (input: string, expectedOutput: string, hidden = false) => ({ input, expectedOutput, hidden });

const REVERSE_LIST = py(`
import sys


class Node:
    def __init__(self, val, next=None):
        self.val = val
        self.next = next


def reverse_list(head):
    # TODO: reverse the list and return the new head
    return head


def main():
    values = sys.stdin.read().split()
    head = None
    for v in reversed(values):
        head = Node(int(v), head)
    head = reverse_list(head)
    out = []
    while head:
        out.append(str(head.val))
        head = head.next
    print(" ".join(out))


main()
`);

const TWO_SUM = py(`
import sys


def two_sum(nums, target):
    # TODO: return the two indices whose values add up to target
    return [-1, -1]


def main():
    lines = sys.stdin.read().split("\\n")
    nums = list(map(int, lines[0].split()))
    target = int(lines[1])
    i, j = sorted(two_sum(nums, target))
    print(i, j)


main()
`);

const LONGEST_RUN = py(`
import sys


def longest_consecutive(nums):
    # TODO: return the length of the longest consecutive sequence
    return 0


print(longest_consecutive(list(map(int, sys.stdin.read().split()))))
`);

const board = (text: string, level: SubjectLevel): SubjectQuestion => ({
  text,
  level,
  type: "WHITEBOARD",
  probeOnShort: true,
  isRequired: true,
});

const conceptCriteria = (subject: string) => [
  { name: "Conceptual Clarity", description: `Explains core ${subject} concepts accurately, in their own words, without rote definitions.` },
  { name: "Application", description: "Connects theory to practical examples, numericals or real systems." },
  { name: "Problem Solving", description: "Structures an approach to unfamiliar questions and reasons through it step by step." },
  { name: "Communication", description: "Answers clearly and concisely, the way they would in a viva or placement interview." },
];

export const SUBJECTS: Subject[] = [
  /* ───────────────────────── Computer Science & IT ───────────────────────── */
  {
    id: "dsa",
    name: "Data Structures & Algorithms",
    department: "cse",
    description: "Arrays, linked lists, trees, graphs, sorting, complexity analysis.",
    topics: ["Arrays & strings", "Linked lists", "Trees & BST", "Graphs", "Sorting", "Big-O"],
    criteria: [
      { name: "Problem Solving", description: "Breaks problems down, identifies edge cases and arrives at efficient solutions." },
      { name: "Code Quality", description: "Readable, correct code with appropriate data structures." },
      { name: "Complexity Analysis", description: "States and justifies time and space complexity." },
      { name: "Communication", description: "Thinks aloud and explains trade-offs clearly." },
    ],
    questions: [
      open("What is the difference between an array and a linked list? When would you prefer one over the other?", 1),
      single("What is the worst-case time complexity of searching in a balanced binary search tree?", 1, ["O(1)", "O(log n)", "O(n)", "O(n log n)"]),
      coding(
        "Write a function to reverse a singly linked list. Input: one line of space-separated integers (the list, head first). Output: the reversed list as space-separated integers.",
        1,
        "Explain both iterative and recursive approaches if you can.",
        {
          starterCode: REVERSE_LIST,
          testCases: [tc("1 2 3 4 5", "5 4 3 2 1"), tc("10 20", "20 10"), tc("7", "7", true), tc("", "", true), tc("3 3 1 3", "3 1 3 3", true)],
        },
      ),
      coding(
        "Given an array of integers and a target, return the indices of two numbers that add up to the target. Input: line 1 has the space-separated integers, line 2 the target. Output: the two 0-based indices, smaller first, separated by a space. Exactly one answer exists.",
        2,
        "An O(n) solution using a hash map is expected.",
        {
          starterCode: TWO_SUM,
          testCases: [
            tc("2 7 11 15\n9", "0 1"),
            tc("3 2 4\n6", "1 2"),
            tc("3 3\n6", "0 1", true),
            tc("-1 -2 -3 -4 -5\n-8", "2 4", true),
            tc("0 4 3 0\n0", "0 3", true),
            tc("1 5 9 14 20\n29", "2 4", true),
          ],
        },
      ),
      open("Explain how quicksort works. What is its worst case, and how do you avoid it in practice?", 2),
      coding(
        "Given an array of integers, return the length of the longest consecutive sequence. Example: [100, 4, 200, 1, 3, 2] → 4. Input: one line of space-separated integers (may be empty). Output: the length.",
        3,
        "Aim for O(n) time.",
        {
          starterCode: LONGEST_RUN,
          testCases: [
            tc("100 4 200 1 3 2", "4"),
            tc("0 3 7 2 5 8 4 6 0 1", "9"),
            tc("", "0", true),
            tc("1 2 0 1", "3", true),
            tc("9 1 -3 2 4 8 3 -1 6 -2 -4 7", "4", true),
            tc("5", "1", true),
          ],
        },
      ),
      open("How would you detect a cycle in a directed graph? Compare the DFS and Kahn's-algorithm approaches.", 3),
    ],
  },
  {
    id: "oop",
    name: "Object-Oriented Programming",
    department: "cse",
    description: "Classes, inheritance, polymorphism, encapsulation, SOLID — in Java/C++/Python.",
    topics: ["Classes & objects", "Inheritance", "Polymorphism", "Abstraction", "SOLID"],
    criteria: conceptCriteria("OOP"),
    questions: [
      open("Explain the four pillars of OOP with a real-world example for each.", 1),
      single("Which feature allows the same method name to behave differently based on the object calling it?", 1, ["Encapsulation", "Polymorphism", "Abstraction", "Composition"]),
      open("What is the difference between method overloading and method overriding?", 1),
      open("Abstract class vs interface — when would you use each? Give an example from a project.", 2),
      open("Explain composition over inheritance. Describe a situation where inheritance caused problems.", 2),
      board("Design the classes for a library management system. Show the main classes, their attributes and relationships.", 3),
      open("Pick any two SOLID principles and explain how violating them makes code harder to maintain.", 3),
    ],
  },
  {
    id: "dbms",
    name: "Database Management Systems",
    department: "cse",
    description: "SQL, normalization, transactions, indexing, ER modelling.",
    topics: ["SQL", "Normalization", "ACID", "Indexing", "ER diagrams", "Joins"],
    criteria: conceptCriteria("DBMS"),
    questions: [
      open("What is a primary key and a foreign key? How do they enforce relationships between tables?", 1),
      single("Which normal form removes transitive dependencies?", 1, ["1NF", "2NF", "3NF", "BCNF"]),
      open("Explain the ACID properties with the example of a bank transfer.", 2),
      coding("Write an SQL query to find the second-highest salary from an Employee(id, name, salary) table.", 2),
      open("What is the difference between INNER JOIN, LEFT JOIN and FULL OUTER JOIN? When would you use each?", 2),
      open("How does a B+ tree index speed up queries? When can adding an index make things slower?", 3),
      board("Draw an ER diagram for a college system with students, courses, faculty and enrolments.", 3),
    ],
  },
  {
    id: "os",
    name: "Operating Systems",
    department: "cse",
    description: "Processes, threads, scheduling, memory management, deadlocks.",
    topics: ["Processes & threads", "CPU scheduling", "Paging", "Deadlocks", "Synchronization"],
    criteria: conceptCriteria("operating systems"),
    questions: [
      open("What is the difference between a process and a thread?", 1),
      single("Which scheduling algorithm can cause starvation of long processes?", 1, ["FCFS", "Round Robin", "Shortest Job First", "FIFO"]),
      open("What are the four necessary conditions for a deadlock? How can you prevent one?", 2),
      open("Explain paging and virtual memory. What happens on a page fault?", 2),
      open("Mutex vs semaphore — explain with an example such as the producer-consumer problem.", 2),
      open("Explain thrashing. How would you detect and reduce it on a busy server?", 3),
    ],
  },
  {
    id: "cn",
    name: "Computer Networks",
    department: "cse",
    description: "OSI/TCP-IP models, routing, TCP vs UDP, DNS, HTTP.",
    topics: ["OSI model", "TCP/UDP", "IP addressing", "DNS", "HTTP/HTTPS"],
    criteria: conceptCriteria("computer networks"),
    questions: [
      open("Name the layers of the OSI model and one protocol that works at each layer.", 1),
      single("Which protocol is connection-oriented and guarantees delivery?", 1, ["UDP", "TCP", "IP", "ICMP"]),
      open("What happens, step by step, when you type a URL into a browser and press Enter?", 2),
      open("Explain the TCP three-way handshake and why it is needed.", 2),
      open("How does HTTPS keep data secure? Explain the role of certificates and TLS.", 3),
      open("What is subnetting? Split 192.168.1.0/24 into four equal subnets and explain your working.", 3),
    ],
  },
  {
    id: "web-dev",
    name: "Web Development",
    department: "cse",
    description: "HTML, CSS, JavaScript, React, REST APIs, backend basics.",
    topics: ["HTML/CSS", "JavaScript", "React", "REST APIs", "Node.js"],
    criteria: conceptCriteria("web development"),
    questions: [
      open("What is the difference between var, let and const in JavaScript?", 1),
      single("Which HTTP method should be used to update part of an existing resource?", 1, ["GET", "POST", "PATCH", "DELETE"]),
      coding("Write a JavaScript function that debounces another function by a given delay.", 2),
      open("Explain the virtual DOM in React and why keys matter in lists.", 2),
      open("How would you design a REST API for a college event registration system? Describe endpoints and status codes.", 3),
      open("Walk me through a web project you built. What was the hardest bug and how did you fix it?", 2),
    ],
  },
  {
    id: "software-engg",
    name: "Software Engineering",
    department: "cse",
    description: "SDLC, Agile, testing, version control, system design basics.",
    topics: ["SDLC models", "Agile/Scrum", "Testing", "Git", "System design"],
    criteria: conceptCriteria("software engineering"),
    questions: [
      open("Compare the Waterfall and Agile models. Which suits a college final-year project and why?", 1),
      single("Which testing checks individual functions or modules in isolation?", 1, ["Integration testing", "Unit testing", "System testing", "Acceptance testing"]),
      open("How do you use Git branches when working in a team? What do you do about a merge conflict?", 2),
      open("Explain the difference between functional and non-functional requirements with examples.", 2),
      open("How would you design a URL-shortening service? Describe components, storage and how you'd handle high traffic.", 3),
    ],
  },

  /* ───────────────────────── Data Science & AI ───────────────────────── */
  {
    id: "ml",
    name: "Machine Learning",
    department: "data-ai",
    description: "Supervised/unsupervised learning, evaluation metrics, overfitting, common models.",
    topics: ["Regression", "Classification", "Clustering", "Bias-variance", "Metrics"],
    criteria: conceptCriteria("machine learning"),
    questions: [
      open("What is the difference between supervised and unsupervised learning? Give one example of each.", 1),
      single("Which metric is most appropriate for a highly imbalanced fraud-detection dataset?", 2, ["Accuracy", "Precision/Recall (F1)", "Mean squared error", "R-squared"]),
      open("Explain overfitting and three techniques you can use to reduce it.", 1),
      open("How does a decision tree decide where to split? Compare Gini impurity and entropy.", 2),
      open("Explain the bias-variance trade-off using a real model you have trained.", 3),
      open("Walk me through how you would build a model to predict student placement outcomes — from data to deployment.", 3),
    ],
  },
  {
    id: "python-ds",
    name: "Python for Data Science",
    department: "data-ai",
    description: "Python, NumPy, Pandas, data cleaning and visualisation.",
    topics: ["Python basics", "NumPy", "Pandas", "Data cleaning", "Matplotlib"],
    criteria: conceptCriteria("Python and data analysis"),
    questions: [
      open("What is the difference between a list, a tuple and a dictionary in Python?", 1),
      coding("Using Pandas, load a CSV of student marks and print the average marks per department.", 2),
      open("How do you handle missing values in a dataset? When would you drop vs impute?", 2),
      single("Which Pandas method combines two DataFrames on a common column?", 1, ["concat", "merge", "append", "stack"]),
      open("Explain vectorisation in NumPy and why it is faster than Python loops.", 3),
    ],
  },
  {
    id: "genai",
    name: "Generative AI & LLMs",
    department: "data-ai",
    description: "Transformers, prompting, RAG, embeddings, responsible AI.",
    topics: ["Transformers", "Prompt engineering", "Embeddings", "RAG", "Responsible AI"],
    criteria: conceptCriteria("generative AI"),
    questions: [
      open("In simple terms, how does a large language model generate text?", 1),
      open("What is prompt engineering? Show how you would improve a vague prompt.", 1),
      open("What are embeddings and how are they used in semantic search?", 2),
      open("Explain Retrieval-Augmented Generation. Why is it used instead of fine-tuning in many apps?", 2),
      open("What are hallucinations? Describe how you would evaluate and reduce them in a college chatbot.", 3),
    ],
  },

  /* ───────────────────────── Electronics & Communication ───────────────────────── */
  {
    id: "digital-electronics",
    name: "Digital Electronics",
    department: "ece",
    description: "Logic gates, Boolean algebra, combinational and sequential circuits.",
    topics: ["Logic gates", "K-maps", "Flip-flops", "Counters", "Multiplexers"],
    criteria: conceptCriteria("digital electronics"),
    questions: [
      open("Why are NAND and NOR called universal gates? Show how to build an AND gate using only NAND.", 1),
      single("How many select lines does an 8:1 multiplexer need?", 1, ["2", "3", "4", "8"]),
      open("What is the difference between combinational and sequential circuits?", 1),
      open("Explain the working of a JK flip-flop and the race-around condition.", 2),
      board("Simplify F(A,B,C,D) = Σm(0,1,2,5,8,9,10) using a K-map. Show your grouping.", 2),
      open("Design a mod-6 synchronous counter. Explain your state table and choice of flip-flops.", 3),
    ],
  },
  {
    id: "analog-circuits",
    name: "Analog Circuits",
    department: "ece",
    description: "Diodes, BJTs, MOSFETs, op-amps, amplifiers and oscillators.",
    topics: ["Diodes", "BJT", "MOSFET", "Op-amps", "Feedback"],
    criteria: conceptCriteria("analog electronics"),
    questions: [
      open("Explain how a PN junction diode works in forward and reverse bias.", 1),
      open("What are the characteristics of an ideal op-amp?", 1),
      single("Which BJT configuration provides the highest voltage gain?", 2, ["Common base", "Common emitter", "Common collector", "Emitter follower"]),
      open("Explain negative feedback in amplifiers and its effect on gain and bandwidth.", 2),
      open("What is the Barkhausen criterion? Explain with an RC phase-shift oscillator.", 3),
    ],
  },
  {
    id: "embedded",
    name: "Microprocessors & Embedded Systems",
    department: "ece",
    description: "8085/8086, microcontrollers, interrupts, IoT basics.",
    topics: ["8085/8086", "Microcontrollers", "Interrupts", "Serial communication", "IoT"],
    criteria: conceptCriteria("embedded systems"),
    questions: [
      open("What is the difference between a microprocessor and a microcontroller?", 1),
      single("Which protocol uses only two wires, SDA and SCL?", 1, ["SPI", "UART", "I2C", "CAN"]),
      open("What is an interrupt? How does an ISR differ from a normal function?", 2),
      open("Describe an embedded or IoT project you built. Which sensors and microcontroller did you use and why?", 2),
      open("How would you design a low-power battery-operated sensor node? Discuss sleep modes and duty cycling.", 3),
    ],
  },
  {
    id: "signals",
    name: "Signals & Systems / Communication",
    department: "ece",
    description: "Fourier analysis, sampling, modulation, digital communication.",
    topics: ["Fourier transform", "Sampling theorem", "AM/FM", "Digital modulation"],
    criteria: conceptCriteria("signals and communication"),
    questions: [
      open("State the Nyquist sampling theorem. What happens if you sample below the Nyquist rate?", 1),
      single("Which modulation is most immune to amplitude noise?", 1, ["AM", "FM", "DSB-SC", "SSB"]),
      open("Explain the difference between the Fourier series and the Fourier transform.", 2),
      open("Compare ASK, FSK and PSK in terms of bandwidth and noise performance.", 3),
    ],
  },

  /* ───────────────────────── Electrical ───────────────────────── */
  {
    id: "electrical-machines",
    name: "Electrical Machines",
    department: "eee",
    description: "Transformers, DC machines, induction and synchronous motors.",
    topics: ["Transformers", "DC machines", "Induction motors", "Synchronous machines"],
    criteria: conceptCriteria("electrical machines"),
    questions: [
      open("Explain the working principle of a transformer. Why can it not work on DC?", 1),
      single("Why is the rotor of an induction motor never at synchronous speed?", 2, ["To reduce losses", "Torque requires relative motion (slip)", "Due to friction only", "Because of the commutator"]),
      open("What are the losses in a transformer and how are they minimised?", 2),
      open("Explain different methods of speed control of an induction motor and where each is used.", 3),
    ],
  },
  {
    id: "power-systems",
    name: "Power Systems",
    department: "eee",
    description: "Generation, transmission, distribution, protection, renewables.",
    topics: ["Transmission lines", "Faults", "Protection", "Power factor", "Renewables"],
    criteria: conceptCriteria("power systems"),
    questions: [
      open("Why is power transmitted at high voltage?", 1),
      open("What is power factor, and why do utilities penalise low power factor?", 1),
      open("Explain the types of faults in a power system and which is most common.", 2),
      open("What challenges does large-scale solar integration create for the grid, and how are they addressed?", 3),
    ],
  },

  /* ───────────────────────── Mechanical ───────────────────────── */
  {
    id: "thermodynamics",
    name: "Thermodynamics",
    department: "mech",
    description: "Laws of thermodynamics, cycles, entropy, IC engines.",
    topics: ["Laws of thermodynamics", "Entropy", "Carnot/Otto/Diesel cycles", "Refrigeration"],
    criteria: conceptCriteria("thermodynamics"),
    questions: [
      open("State the first and second laws of thermodynamics with a practical example.", 1),
      single("Which cycle is the ideal cycle for a petrol (SI) engine?", 1, ["Diesel", "Otto", "Rankine", "Brayton"]),
      open("What is entropy? Why does the entropy of an isolated system never decrease?", 2),
      open("Compare the Otto and Diesel cycles. Why do diesel engines have higher efficiency?", 2),
      open("How would you improve the efficiency of a thermal power plant's Rankine cycle?", 3),
    ],
  },
  {
    id: "som",
    name: "Strength of Materials",
    department: "mech",
    description: "Stress, strain, bending, torsion, columns.",
    topics: ["Stress & strain", "Bending moment", "Torsion", "Columns", "Failure theories"],
    criteria: conceptCriteria("strength of materials"),
    questions: [
      open("Explain the stress-strain curve for mild steel and mark the key points.", 1),
      single("Where is bending stress maximum in a simply supported rectangular beam section?", 2, ["At the neutral axis", "At the extreme fibres", "At the centroid", "Uniform everywhere"]),
      board("Draw the shear force and bending moment diagrams for a simply supported beam with a central point load.", 2),
      open("Compare failure theories. Which would you use for a ductile shaft and why?", 3),
    ],
  },
  {
    id: "manufacturing",
    name: "Manufacturing & Design",
    department: "mech",
    description: "Machining, casting, welding, CAD/CAM, design of machine elements.",
    topics: ["Machining", "Casting", "Welding", "CAD/CAM", "Tolerances"],
    criteria: conceptCriteria("manufacturing and design"),
    questions: [
      open("What is the difference between casting and forging? Give one product made by each.", 1),
      open("Explain tolerance, allowance and fits with an example.", 2),
      open("Describe a CAD model or mechanical project you made. Which design decisions did you make and why?", 2),
      open("How would you reduce the cost of manufacturing a component without reducing its quality?", 3),
    ],
  },

  /* ───────────────────────── Civil ───────────────────────── */
  {
    id: "structural",
    name: "Structural Engineering",
    department: "civil",
    description: "RCC, steel structures, loads, beams and columns.",
    topics: ["RCC design", "Loads", "Beams & columns", "IS codes"],
    criteria: conceptCriteria("structural engineering"),
    questions: [
      open("Why is steel used in reinforced concrete? What are the roles of concrete and steel?", 1),
      open("What types of loads act on a building? Explain dead, live and wind loads.", 1),
      single("Which IS code is used for the design of plain and reinforced concrete?", 2, ["IS 800", "IS 456", "IS 875", "IS 1893"]),
      open("Explain the difference between one-way and two-way slabs and how you decide which to use.", 2),
      open("How would you make a multi-storey building earthquake resistant?", 3),
    ],
  },
  {
    id: "geotech",
    name: "Geotechnical & Transportation",
    department: "civil",
    description: "Soil mechanics, foundations, highway engineering.",
    topics: ["Soil classification", "Bearing capacity", "Foundations", "Pavements"],
    criteria: conceptCriteria("geotechnical and transportation engineering"),
    questions: [
      open("What is bearing capacity of soil and why is it important for foundation design?", 1),
      open("Compare shallow and deep foundations. When would you use pile foundations?", 2),
      open("Explain the difference between flexible and rigid pavements.", 2),
      open("A road keeps developing potholes after every monsoon. How would you investigate and fix it?", 3),
    ],
  },

  /* ───────────────────────── Management ───────────────────────── */
  {
    id: "marketing",
    name: "Marketing Management",
    department: "mgmt",
    description: "4Ps, STP, branding, digital marketing, consumer behaviour.",
    topics: ["4Ps", "Segmentation & targeting", "Branding", "Digital marketing"],
    criteria: [
      { name: "Business Understanding", description: "Applies marketing frameworks correctly to the situation." },
      { name: "Structured Thinking", description: "Organises answers logically, e.g. framework → analysis → recommendation." },
      { name: "Creativity", description: "Proposes original, practical ideas." },
      { name: "Communication", description: "Presents ideas persuasively and concisely." },
    ],
    questions: [
      open("Explain the 4Ps of marketing using a brand you like.", 1),
      open("What is segmentation, targeting and positioning? Apply it to an EdTech product for Tier-2 cities.", 2),
      open("How would you launch a new energy drink in India with a budget of ₹50 lakh?", 3),
      single("Which metric best measures the efficiency of a paid digital campaign?", 2, ["Impressions", "Customer acquisition cost", "Follower count", "Page views"]),
      open("Sell me this pen.", 2),
    ],
  },
  {
    id: "finance-mgmt",
    name: "Financial Management",
    department: "mgmt",
    description: "Time value of money, capital budgeting, working capital, ratios.",
    topics: ["TVM", "NPV/IRR", "Working capital", "Cost of capital"],
    criteria: conceptCriteria("financial management"),
    questions: [
      open("What is the time value of money? Why is ₹100 today worth more than ₹100 next year?", 1),
      open("Compare NPV and IRR. Which would you trust if they give conflicting decisions?", 2),
      open("What is working capital and how would you manage a working-capital crunch in a small business?", 2),
      open("A company wants to expand. Should it raise debt or equity? Walk me through your reasoning.", 3),
    ],
  },
  {
    id: "hr-ob",
    name: "HR & Organisational Behaviour",
    department: "mgmt",
    description: "Motivation theories, leadership, recruitment, conflict management.",
    topics: ["Motivation theories", "Leadership styles", "Recruitment", "Conflict"],
    criteria: conceptCriteria("HR and organisational behaviour"),
    questions: [
      open("Explain Maslow's hierarchy of needs. Is it still relevant to Gen-Z employees?", 1),
      open("Compare transformational and transactional leadership with examples.", 2),
      open("How would you reduce attrition in a 200-person BPO?", 3),
      open("Two high performers on your team are in conflict. How do you handle it?", 2),
    ],
  },

  /* ───────────────────────── Commerce ───────────────────────── */
  {
    id: "accounting",
    name: "Financial Accounting",
    department: "commerce",
    description: "Journal entries, final accounts, depreciation, GST basics.",
    topics: ["Double entry", "Final accounts", "Depreciation", "GST"],
    criteria: conceptCriteria("accounting"),
    questions: [
      open("Explain the golden rules of accounting with one example each.", 1),
      single("Which statement shows a company's financial position at a point in time?", 1, ["Profit & Loss account", "Balance sheet", "Cash flow statement", "Trial balance"]),
      open("What is depreciation? Compare the straight-line and written-down-value methods.", 2),
      open("Explain input tax credit under GST with a simple example.", 2),
      open("A company shows profit but has no cash. How is that possible?", 3),
    ],
  },
  {
    id: "economics",
    name: "Economics",
    department: "commerce",
    description: "Micro and macroeconomics, inflation, monetary policy, Indian economy.",
    topics: ["Demand & supply", "Elasticity", "Inflation", "Monetary policy", "GDP"],
    criteria: conceptCriteria("economics"),
    questions: [
      open("Explain the law of demand and its exceptions.", 1),
      open("What is inflation? How does the RBI use the repo rate to control it?", 2),
      open("What is the difference between GDP and GNP?", 1),
      open("How would a sharp rise in crude oil prices affect the Indian economy?", 3),
    ],
  },

  /* ───────────────────────── Placement Readiness ───────────────────────── */
  {
    id: "hr-interview",
    name: "HR Interview",
    department: "placement",
    description: "Tell-me-about-yourself, strengths, goals — the round every student faces.",
    topics: ["Self-introduction", "Strengths & weaknesses", "Career goals", "Company fit"],
    criteria: [
      { name: "Self-awareness", description: "Knows their strengths, weaknesses and goals and backs them with examples." },
      { name: "Communication", description: "Speaks clearly and confidently with good structure." },
      { name: "Professionalism", description: "Positive attitude, appropriate tone, honest answers." },
      { name: "Role Fit", description: "Shows motivation for the role and some knowledge of the company." },
    ],
    questions: [
      open("Tell me about yourself.", 1),
      open("What are your strengths and one weakness you are working on?", 1),
      open("Where do you see yourself in five years?", 1),
      open("Why should we hire you over other students from your batch?", 2),
      open("Are you open to relocation and working in shifts? Why or why not?", 2),
      open("Tell me about a failure — in academics or a project — and what you learned from it.", 2),
    ],
  },
  {
    id: "behavioral",
    name: "Behavioural & Teamwork",
    department: "placement",
    description: "STAR-format questions on leadership, conflict and teamwork.",
    topics: ["Leadership", "Teamwork", "Conflict", "Time management"],
    criteria: [
      { name: "STAR Structure", description: "Uses Situation, Task, Action, Result to answer." },
      { name: "Teamwork", description: "Works well with others and shares credit." },
      { name: "Ownership", description: "Takes initiative and responsibility for outcomes." },
      { name: "Communication", description: "Clear and concise storytelling." },
    ],
    questions: [
      open("Tell me about a time you led a team — in a project, club or fest. What was the outcome?", 1),
      open("Describe a conflict with a teammate and how you resolved it.", 2),
      open("Tell me about a time you had to meet a tight deadline with competing priorities.", 2),
      open("Describe a time you received critical feedback. What did you change afterwards?", 3),
    ],
  },
  {
    id: "project-viva",
    name: "Project Viva",
    department: "placement",
    description: "Deep dive into the student's final-year or internship project.",
    topics: ["Problem statement", "Architecture", "Own contribution", "Results", "Future scope"],
    criteria: [
      { name: "Ownership", description: "Clearly explains their own contribution versus the team's." },
      { name: "Technical Depth", description: "Understands why each design and technology choice was made." },
      { name: "Results & Evaluation", description: "Can quantify outcomes and discuss limitations honestly." },
      { name: "Communication", description: "Explains the project clearly to a non-expert." },
    ],
    questions: [
      open("Explain your final-year project in two minutes as if I know nothing about it.", 1),
      open("What was your individual contribution to the project?", 1),
      open("Why did you choose this technology stack or method? What alternatives did you consider?", 2),
      open("What were the results, and how did you measure them?", 2),
      board("Draw the architecture or block diagram of your project and walk me through the data flow.", 3),
      open("If you had three more months, what would you improve and why?", 3),
    ],
  },
  {
    id: "communication",
    name: "Communication & English",
    department: "placement",
    description: "Spoken English, articulation and confidence for GDs and interviews.",
    topics: ["Articulation", "Extempore", "Opinion & reasoning", "Listening"],
    criteria: [
      { name: "Fluency", description: "Speaks smoothly with few long pauses or fillers." },
      { name: "Grammar & Vocabulary", description: "Uses correct grammar and appropriate words." },
      { name: "Structure", description: "Opens, supports and closes ideas logically." },
      { name: "Confidence", description: "Sounds sure of themselves and engages the listener." },
    ],
    questions: [
      open("Speak for one minute on: 'Should attendance be compulsory in college?'", 1),
      open("Describe your hometown to someone who has never been to India.", 1),
      open("Is AI going to take away more jobs than it creates? Give your opinion with reasons.", 2),
      open("Summarise a book, film or news story you recently read or watched and what you took from it.", 2),
    ],
  },
  {
    id: "aptitude",
    name: "Aptitude & Reasoning",
    department: "placement",
    description: "Quantitative aptitude and logical reasoning, explained aloud.",
    topics: ["Percentages", "Time & work", "Probability", "Puzzles"],
    criteria: [
      { name: "Accuracy", description: "Reaches the correct answer." },
      { name: "Approach", description: "Uses an efficient method and explains each step." },
      { name: "Speed", description: "Solves without getting stuck on unnecessary working." },
      { name: "Communication", description: "Explains reasoning clearly while solving." },
    ],
    questions: [
      single("A can finish a job in 10 days and B in 15 days. Working together, how many days will they take?", 1, ["5", "6", "8", "12.5"]),
      single("A price rises by 20% and then falls by 20%. What is the net change?", 1, ["0%", "4% decrease", "4% increase", "2% decrease"]),
      open("Two dice are rolled. What is the probability that the sum is 8? Explain your working.", 2),
      open("You have 8 identical-looking balls; one is heavier. With a balance scale, how do you find it in two weighings?", 3),
      open("Estimate how many two-wheelers are sold in India each month. Walk me through your assumptions.", 3),
    ],
  },
];

export function getSubject(id: string): Subject | undefined {
  return SUBJECTS.find((s) => s.id === id);
}

export interface SubjectInterviewOptions {
  subjectIds: string[];
  level: SubjectLevel;
  questionsPerSubject: number;
  timeLimitMinutes?: number;
  title?: string;
}

/**
 * Picks the questions closest to the requested level for each subject and
 * builds an interview template the existing create pipeline can insert.
 */
export function buildSubjectInterview(opts: SubjectInterviewOptions): InterviewTemplate {
  const subjects = opts.subjectIds
    .map(getSubject)
    .filter((s): s is Subject => !!s);
  if (subjects.length === 0) {
    throw new Error("Select at least one subject");
  }

  const perSubject = Math.max(1, Math.min(10, Math.floor(opts.questionsPerSubject)));
  const level = SUBJECT_LEVELS.find((l) => l.value === opts.level) ?? SUBJECT_LEVELS[1];

  const questions: TemplateQuestion[] = [];
  for (const subject of subjects) {
    const picked = subject.questions
      .map((q, idx) => ({ q, idx }))
      .sort(
        (a, b) =>
          Math.abs(a.q.level - level.value) - Math.abs(b.q.level - level.value) ||
          a.idx - b.idx,
      )
      .slice(0, perSubject)
      .sort((a, b) => a.q.level - b.q.level || a.idx - b.idx);
    for (const { q } of picked) {
      questions.push({
        text: q.text,
        type: q.type,
        options: q.options,
        probeOnShort: q.probeOnShort,
        isRequired: q.isRequired,
        description: q.description ?? `Subject: ${subject.name}`,
        order: questions.length,
        ...(q.starterCode ? { starterCode: q.starterCode } : {}),
        ...(q.testCases ? { testCases: q.testCases } : {}),
      });
    }
  }

  // Merge criteria by name so multi-subject interviews don't repeat "Communication" etc.
  const criteriaByName = new Map<string, { name: string; description: string }>();
  for (const subject of subjects) {
    for (const c of subject.criteria) {
      if (!criteriaByName.has(c.name)) criteriaByName.set(c.name, c);
    }
  }

  const names = subjects.map((s) => s.name);
  const subjectList =
    names.length <= 2 ? names.join(" & ") : `${names.slice(0, 2).join(", ")} +${names.length - 2} more`;
  const topics = subjects.flatMap((s) => s.topics);
  const isPlacement = subjects.every((s) => s.department === "placement");

  const timeLimit =
    opts.timeLimitMinutes && opts.timeLimitMinutes > 0
      ? Math.round(opts.timeLimitMinutes)
      : Math.min(90, Math.max(10, questions.length * 4));

  return {
    id: `subjects:${subjects.map((s) => s.id).join("+")}:${level.value}`,
    title: opts.title?.trim() || `${subjectList} — ${level.label} Mock Interview`,
    description: `${level.label} mock interview covering ${names.join(", ")}.`,
    objective:
      `This is a mock ${isPlacement ? "placement" : "subject viva / technical"} interview for a college student. ` +
      `Subjects: ${names.join(", ")}. Level: ${level.label} (${level.hint}). ` +
      `Key topics: ${topics.join(", ")}. ` +
      "Act as a fair but rigorous campus interviewer: ask the listed questions, probe weak or memorised answers " +
      "with follow-ups that test real understanding, give the student a chance to correct themselves, and " +
      "keep the difficulty appropriate to the level. The goal is practice and learning, so stay encouraging.",
    icon: "GraduationCap",
    aiTone: level.value === 1 ? "FRIENDLY" : "PROFESSIONAL",
    followUpDepth: level.value === 1 ? "LIGHT" : level.value === 2 ? "MODERATE" : "DEEP",
    assessmentCriteria: Array.from(criteriaByName.values()).slice(0, 6),
    chatEnabled: true,
    voiceEnabled: true,
    videoEnabled: true,
    timeLimitMinutes: timeLimit,
    // Colleges want fair, comparable mock interviews, so proctoring is on by default.
    antiCheatingEnabled: true,
    questions,
  };
}
