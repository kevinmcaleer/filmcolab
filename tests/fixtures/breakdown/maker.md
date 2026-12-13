// Title: Build a Robot Arm with a Raspberry Pi Pico
// Style: youtube

### Intro

## Hook
! TALKING HEAD
@KEV
Today we're building a robot arm that can pick up a sweet and hand it to you. It costs less than twenty pounds, and you can 3D print every part yourself.

! B-ROLL
The finished robot arm picks up a jelly bean and drops it into a cup.

### What you need

! TOP DOWN
Parts laid out on the cutting mat: a Raspberry Pi Pico, four SG90 servos, a breadboard, jumper wires, a USB cable and a battery pack.

@KEV
You'll need a Raspberry Pi Pico, four servos, a breadboard and some jumper wires. I'm also using a servo driver board, but that's optional. The idea is to keep the cost down.

### Printing the parts

! B-ROLL
Timelapse of the 3D printer laying down the base in orange filament.

@KEV
The parts take about three hours to print. I used PLA filament with no supports. Clean up the holes with a small screwdriver or a craft knife.

! CLOSE ON
Kev pushes a servo into the printed bracket and tightens the screws with a screwdriver.

### Wiring

! TOP DOWN
Kev solders header pins onto the Pico with a soldering iron, then plugs it into the breadboard.

@KEV
Connect the signal wire from each servo to a GPIO pin. Power comes from the battery pack, not the Pico, otherwise the board will reset every time a motor moves.

### The code

! SCREEN RECORDING
Thonny open with main.py. Kev types the servo class and runs the program.

@KEV
In MicroPython we set up PWM on each pin at fifty hertz. Then one function moves the arm to an angle. There's a link to the code on GitHub in the description.

### Outro

! TALKING HEAD
@KEV
If you build one, send me a photo. And if you want to see the gripper upgrade, check out the next video.
