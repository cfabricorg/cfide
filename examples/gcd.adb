with Ada.Text_IO; use Ada.Text_IO;

procedure Main is
   A : Integer := 84;
   B : Integer := 30;
   R : Integer := 0;
begin
   while B /= 0 loop
      R := A mod B;
      A := B;
      B := R;
   end loop;
   Put_Line(Integer'Image(A));
end Main;
